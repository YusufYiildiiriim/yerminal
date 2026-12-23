//! Endpoints (named pipe, Unix socket) and the per-connection request loop.

use std::sync::Arc;
use std::time::Duration;

use serde_json::Value;
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, BufReader};

use super::protocol::{self, codes, BridgeError, Hello, HelloResult, Response, MAX_LINE_BYTES};
use super::MethodRegistry;

tokio::task_local! {
    /// Client name (`hello.client`) of the connection a method call came from.
    pub(crate) static CLIENT: String;
    /// Process id of the client of the connection a method call came from, when the OS told it.
    pub(crate) static PEER_PID: Option<u32>;
}

/// Accept loops give up after this many accept failures in a row (no busy loop on a broken endpoint).
const MAX_ACCEPT_FAILURES: u32 = 8;

/// What every connection of one endpoint shares.
pub(crate) struct Shared<C> {
    pub registry: MethodRegistry<C>,
    pub ctx: C,
    pub app_version: String,
}

/// Pause between two tries to open a taken or not yet free endpoint.
pub(crate) const RETRY_INTERVAL: Duration = Duration::from_secs(3);

/// The endpoint this build serves and advertises to terminals (`YERMINAL_BRIDGE`); empty when the
/// platform has none. Debug builds (`npm run dev`) use their own channel, so an installed release
/// and a dev build never fight over one endpoint.
pub(crate) fn default_endpoint() -> String {
    let dev = cfg!(debug_assertions);
    #[cfg(windows)]
    {
        pipe_name(&std::env::var("USERNAME").unwrap_or_default(), dev)
    }
    #[cfg(unix)]
    {
        socket_path(std::env::var_os("XDG_RUNTIME_DIR"), dev).map(|p| p.display().to_string()).unwrap_or_default()
    }
    #[cfg(not(any(windows, unix)))]
    {
        let _ = dev;
        String::new()
    }
}

/// Serves `endpoint` in the background and returns at once. Must run inside the Tokio runtime.
/// When the endpoint is taken or cannot be opened yet, it retries every [`RETRY_INTERVAL`]; the
/// app runs without the bridge meanwhile. `on_listen` runs once, when a try succeeds.
pub(crate) fn listen_default<C, F>(endpoint: String, shared: Arc<Shared<C>>, on_listen: F)
where
    C: Clone + Send + Sync + 'static,
    F: FnOnce() + Send + 'static,
{
    if endpoint.is_empty() {
        eprintln!("[bridge] no endpoint on this platform (XDG_RUNTIME_DIR unset?); running without the bridge");
        return;
    }
    tokio::spawn(async move {
        retry_bind(&endpoint, RETRY_INTERVAL, || listen_at(&endpoint, shared.clone())).await;
        on_listen();
    });
}

/// Runs `attempt` until it succeeds, sleeping `interval` between tries. Logs the first failure and
/// the success only, never one line per retry.
pub(crate) async fn retry_bind<A>(name: &str, interval: Duration, mut attempt: A)
where
    A: FnMut() -> std::io::Result<()>,
{
    let mut logged_failure = false;
    loop {
        match attempt() {
            Ok(()) => {
                eprintln!("[bridge] listening on {name}");
                return;
            }
            Err(e) => {
                if !logged_failure {
                    logged_failure = true;
                    eprintln!(
                        "[bridge] cannot open {name} ({e}); retrying in the background (another yerminal may own it)"
                    );
                }
                tokio::time::sleep(interval).await;
            }
        }
    }
}

/// Opens `endpoint` on this platform and starts serving it.
fn listen_at<C: Clone + Send + Sync + 'static>(endpoint: &str, shared: Arc<Shared<C>>) -> std::io::Result<()> {
    #[cfg(windows)]
    {
        listen_pipe(endpoint, shared)
    }
    #[cfg(unix)]
    {
        listen_socket(std::path::Path::new(endpoint), shared)
    }
    #[cfg(not(any(windows, unix)))]
    {
        let _ = (endpoint, shared);
        Err(std::io::Error::new(std::io::ErrorKind::Unsupported, "no bridge endpoint on this platform"))
    }
}

// ---------------------------------------------------------------------------
// Windows: named pipe
// ---------------------------------------------------------------------------

/// `\\.\pipe\yerminal-bridge-<user>`; characters outside `[A-Za-z0-9._-]` become `_`. The dev
/// channel adds a `-dev` suffix: `\\.\pipe\yerminal-bridge-<user>-dev`.
#[cfg(any(windows, test))]
pub(crate) fn pipe_name(user: &str, dev: bool) -> String {
    let mut safe: String = user
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-') { c } else { '_' })
        .collect();
    if safe.is_empty() {
        safe.push_str("user");
    }
    let channel = if dev { "-dev" } else { "" };
    format!(r"\\.\pipe\yerminal-bridge-{safe}{channel}")
}

/// Creates the first instance of `name` (fails if any process already has one) and serves it.
#[cfg(windows)]
pub(crate) fn listen_pipe<C: Clone + Send + Sync + 'static>(
    name: &str,
    shared: Arc<Shared<C>>,
) -> std::io::Result<()> {
    use tokio::net::windows::named_pipe::ServerOptions;
    let first = ServerOptions::new()
        .first_pipe_instance(true)
        .reject_remote_clients(true)
        .create(name)?;
    tokio::spawn(pipe_loop(name.to_owned(), first, shared));
    Ok(())
}

#[cfg(windows)]
async fn pipe_loop<C: Clone + Send + Sync + 'static>(
    name: String,
    mut server: tokio::net::windows::named_pipe::NamedPipeServer,
    shared: Arc<Shared<C>>,
) {
    use tokio::net::windows::named_pipe::ServerOptions;
    let next_instance = || ServerOptions::new().reject_remote_clients(true).create(&name);
    let mut failures = 0;
    loop {
        let connected = server.connect().await;
        // A free instance must exist before the connected one is handed over, so the next client finds it.
        let next = match next_instance() {
            Ok(next) => next,
            Err(e) => {
                eprintln!("[bridge] cannot create another instance of {name} ({e}); the bridge stops accepting");
                if connected.is_ok() {
                    let pid = pipe_client_pid(&server);
                    tokio::spawn(serve_connection_from(server, shared.clone(), pid));
                }
                return;
            }
        };
        let current = std::mem::replace(&mut server, next);
        match connected {
            Ok(()) => {
                failures = 0;
                let pid = pipe_client_pid(&current);
                tokio::spawn(serve_connection_from(current, shared.clone(), pid));
            }
            Err(e) => {
                failures += 1;
                eprintln!("[bridge] pipe connect failed ({e})");
                if failures >= MAX_ACCEPT_FAILURES {
                    eprintln!("[bridge] too many failures on {name}; the bridge stops accepting");
                    return;
                }
            }
        }
    }
}

/// The process that connected to `pipe`, read from the OS when the connection opens.
#[cfg(windows)]
fn pipe_client_pid(pipe: &tokio::net::windows::named_pipe::NamedPipeServer) -> Option<u32> {
    use std::os::windows::io::AsRawHandle;
    let mut pid: u32 = 0;
    // SAFETY: the handle is a live pipe handle owned by `pipe`; `pid` is a valid out pointer.
    let ok = unsafe { windows_sys::Win32::System::Pipes::GetNamedPipeClientProcessId(pipe.as_raw_handle(), &mut pid) };
    (ok != 0 && pid != 0).then_some(pid)
}

// ---------------------------------------------------------------------------
// Unix: socket in $XDG_RUNTIME_DIR
// ---------------------------------------------------------------------------

/// `$XDG_RUNTIME_DIR/yerminal/bridge.sock` (dev channel: `bridge-dev.sock`), or `None` when the
/// variable is unset or empty.
#[cfg(any(unix, test))]
pub(crate) fn socket_path(runtime_dir: Option<std::ffi::OsString>, dev: bool) -> Option<std::path::PathBuf> {
    let dir = runtime_dir.filter(|d| !d.is_empty())?;
    let file = if dev { "bridge-dev.sock" } else { "bridge.sock" };
    Some(std::path::PathBuf::from(dir).join("yerminal").join(file))
}

/// Prepares the folder (`0700`), removes a stale socket file and serves `path`.
#[cfg(unix)]
pub(crate) fn listen_socket<C: Clone + Send + Sync + 'static>(
    path: &std::path::Path,
    shared: Arc<Shared<C>>,
) -> std::io::Result<()> {
    let listener = bind_socket(path)?;
    tokio::spawn(socket_loop(listener, shared));
    Ok(())
}

#[cfg(unix)]
pub(crate) fn bind_socket(path: &std::path::Path) -> std::io::Result<tokio::net::UnixListener> {
    use std::os::unix::fs::PermissionsExt;
    let dir = path
        .parent()
        .ok_or_else(|| std::io::Error::new(std::io::ErrorKind::InvalidInput, "socket path has no folder"))?;
    ensure_private_dir(dir)?;
    clear_stale_socket(path)?;
    let listener = tokio::net::UnixListener::bind(path)?;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600))?;
    Ok(listener)
}

/// Creates `dir` with mode `0700`, or tightens an existing folder to `0700`. A symlink or a
/// non-folder at that path is refused (left alone).
#[cfg(unix)]
fn ensure_private_dir(dir: &std::path::Path) -> std::io::Result<()> {
    use std::io::{Error, ErrorKind};
    use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
    match std::fs::symlink_metadata(dir) {
        Ok(meta) if meta.file_type().is_dir() => {}
        Ok(_) => return Err(Error::new(ErrorKind::AlreadyExists, format!("{} is not a folder", dir.display()))),
        Err(e) if e.kind() == ErrorKind::NotFound => std::fs::DirBuilder::new().mode(0o700).create(dir)?,
        Err(e) => return Err(e),
    }
    // The umask may have narrowed the mode on create, and an older folder may be wider.
    std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))
}

/// Removes a socket file nobody listens on. A live socket (another yerminal) is an error, and
/// anything that is not a socket is never removed.
#[cfg(unix)]
fn clear_stale_socket(path: &std::path::Path) -> std::io::Result<()> {
    use std::io::{Error, ErrorKind};
    use std::os::unix::fs::FileTypeExt;
    let meta = match std::fs::symlink_metadata(path) {
        Ok(meta) => meta,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(e),
    };
    if !meta.file_type().is_socket() {
        return Err(Error::new(
            ErrorKind::AlreadyExists,
            format!("{} exists and is not a socket; left alone", path.display()),
        ));
    }
    match std::os::unix::net::UnixStream::connect(path) {
        Ok(_) => Err(Error::new(ErrorKind::AddrInUse, "another yerminal is serving the bridge")),
        Err(e) if e.kind() == ErrorKind::ConnectionRefused => match std::fs::remove_file(path) {
            Err(e) if e.kind() != ErrorKind::NotFound => Err(e),
            _ => Ok(()),
        },
        Err(e) => Err(e),
    }
}

#[cfg(unix)]
async fn socket_loop<C: Clone + Send + Sync + 'static>(listener: tokio::net::UnixListener, shared: Arc<Shared<C>>) {
    let mut failures = 0;
    loop {
        match listener.accept().await {
            Ok((stream, _)) => {
                failures = 0;
                let pid = stream.peer_cred().ok().and_then(|c| c.pid()).and_then(|p| u32::try_from(p).ok());
                tokio::spawn(serve_connection_from(stream, shared.clone(), pid));
            }
            Err(e) => {
                failures += 1;
                eprintln!("[bridge] socket accept failed ({e})");
                if failures >= MAX_ACCEPT_FAILURES {
                    eprintln!("[bridge] too many failures; the bridge stops accepting");
                    return;
                }
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Connection
// ---------------------------------------------------------------------------

/// Serves one connection until the client closes it, a write fails, or the protocol closes it
/// (version mismatch, line too long). Requests are answered in order.
#[cfg(test)]
pub(crate) async fn serve_connection<C, S>(stream: S, shared: Arc<Shared<C>>)
where
    C: Clone + Send + Sync + 'static,
    S: AsyncRead + AsyncWrite,
{
    serve_connection_from(stream, shared, None).await
}

/// [`serve_connection`] for a peer whose process id is known.
pub(crate) async fn serve_connection_from<C, S>(stream: S, shared: Arc<Shared<C>>, peer_pid: Option<u32>)
where
    C: Clone + Send + Sync + 'static,
    S: AsyncRead + AsyncWrite,
{
    let (read, mut write) = tokio::io::split(stream);
    let mut reader = BufReader::new(read);
    let mut client: Option<String> = None;
    let mut line = Vec::new();
    loop {
        line.clear();
        // One byte over the limit is enough to tell an over-long line.
        let limit = MAX_LINE_BYTES as u64 + 1;
        match (&mut reader).take(limit).read_until(b'\n', &mut line).await {
            Ok(0) | Err(_) => return,
            Ok(_) => {}
        }
        let ended = line.last() == Some(&b'\n');
        if ended {
            line.pop();
            if line.last() == Some(&b'\r') {
                line.pop();
            }
        }
        if line.len() > MAX_LINE_BYTES {
            let error = BridgeError::new(
                codes::LINE_TOO_LONG,
                format!("A line may be at most {MAX_LINE_BYTES} bytes; closing the connection"),
            );
            let _ = send(&mut write, &Response::err(Value::Null, error)).await;
            return;
        }
        if !line.iter().all(u8::is_ascii_whitespace) {
            let (reply, close) = handle_line_from(&line, &mut client, &shared, peer_pid).await;
            if send(&mut write, &reply).await.is_err() || close {
                return;
            }
        }
        if !ended {
            return; // the client closed mid-line; the last piece was still answered
        }
    }
}

async fn send<W: AsyncWrite + Unpin>(write: &mut W, reply: &Response) -> std::io::Result<()> {
    let mut bytes = serde_json::to_vec(reply).map_err(std::io::Error::other)?;
    bytes.push(b'\n');
    write.write_all(&bytes).await?;
    write.flush().await
}

/// Answers one request line. The flag tells whether the connection must be closed afterwards.
#[cfg(test)]
pub(crate) async fn handle_line<C: Clone + Send + Sync + 'static>(
    line: &[u8],
    client: &mut Option<String>,
    shared: &Shared<C>,
) -> (Response, bool) {
    handle_line_from(line, client, shared, None).await
}

/// [`handle_line`] for a connection whose peer process id is known.
pub(crate) async fn handle_line_from<C: Clone + Send + Sync + 'static>(
    line: &[u8],
    client: &mut Option<String>,
    shared: &Shared<C>,
    peer_pid: Option<u32>,
) -> (Response, bool) {
    let request = match protocol::parse_request(line) {
        Ok(request) => request,
        Err(reply) => return (*reply, false),
    };
    let id = request.id;
    if request.method == protocol::HELLO {
        if client.is_some() {
            return (Response::err(id, BridgeError::bad_request("hello was already sent on this connection")), false);
        }
        let hello: Hello = match serde_json::from_value(request.params) {
            Ok(hello) => hello,
            Err(e) => return (Response::err(id, BridgeError::bad_request(format!("Bad hello params: {e}"))), false),
        };
        if let Some(error) = protocol::version_mismatch(hello.protocol) {
            return (Response::err(id, error), true);
        }
        *client = Some(hello.client.clone());
        eprintln!("[bridge] {} {} connected", hello.client, hello.client_version);
        let result = HelloResult {
            protocol: protocol::PROTOCOL_VERSION,
            app_version: shared.app_version.clone(),
            methods: shared.registry.names(),
        };
        let result = serde_json::to_value(result).unwrap_or(Value::Null);
        return (Response::ok(id, result), false);
    }
    let Some(client) = client.as_ref() else {
        let error = BridgeError::new(codes::HELLO_REQUIRED, "The first request must be hello");
        return (Response::err(id, error), false);
    };
    let Some(handler) = shared.registry.get(&request.method) else {
        let error = BridgeError::new(codes::UNKNOWN_METHOD, format!("Unknown method `{}`", request.method));
        return (Response::err(id, error), false);
    };
    // Its own task: a panicking handler becomes an error reply instead of killing the connection.
    // The handler sees the client name of the handshake through `super::current_client`.
    let call = CLIENT.scope(client.clone(), PEER_PID.scope(peer_pid, handler(shared.ctx.clone(), request.params)));
    let outcome = match tokio::spawn(call).await {
        Ok(outcome) => outcome,
        Err(_) => Err(BridgeError::internal(format!("Method `{}` failed", request.method))),
    };
    let reply = match outcome {
        Ok(result) => Response::ok(id, result),
        Err(error) => Response::err(id, error),
    };
    (reply, false)
}
