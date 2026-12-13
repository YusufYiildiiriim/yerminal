//! `add_app`: a bridge client asks to add an app to the dock, and the user approves or cancels it
//! in a small window of yerminal itself.
//!
//! Params: `{"kind": "exe"|"web", "name": "...", "target": "...", "args": ["...", ...]}`. For `exe`
//! the target is the full path of an existing local `.exe` (same checks as the file picker), for
//! `web` it is an http(s) address (no `args`). Errors: `bad_request` (params), `duplicate` (already
//! in the list), `busy` (another request is waiting), `rejected` (cancelled, window closed, or no
//! answer within [`APPROVAL_TIMEOUT`]; extra field `reason`: `cancelled` or `timeout`),
//! `unsupported_platform` (not Windows). Result: `{"app": {id, name, kind, args, exe_name}}`.
//!
//! Nothing is started while a request waits or after it is approved: approval only saves the entry.
//!
//! This file is the app-free core (validation, the one-request state machine, the flow over
//! [`ApprovalHost`]); the window and the Tauri commands live in `approval_app`.

use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::oneshot;

use super::protocol::{codes, BridgeError};
use super::{BridgeContext, MethodRegistry, MethodResult};
use crate::app_panel_apps::{self as apps, AppInfo, CustomApp};

/// Name of the method.
pub const ADD_APP: &str = "add_app";
/// Label of the approval window; the approval commands answer this window only.
pub const APPROVAL_WINDOW: &str = "bridge-approval";
/// Emitted (no payload) whenever the waiting request appears, is answered or goes away.
pub const APPROVAL_CHANGED_EVENT: &str = "bridge-approval-changed";
/// Emitted with the new `AppInfo[]` after an approved app was saved.
pub const APPS_CHANGED_EVENT: &str = "app-panel-apps-changed";
/// How long a request waits for the user.
pub const APPROVAL_TIMEOUT: Duration = Duration::from_secs(60);

/// What kind of app a request adds.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AddKind {
    Exe,
    Web,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct AddAppParams {
    kind: AddKind,
    name: String,
    target: String,
    #[serde(default)]
    args: Option<Vec<String>>,
}

/// A checked `add_app` request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ValidAdd {
    pub kind: AddKind,
    pub name: String,
    /// Executable path (`exe`) or cleaned address (`web`).
    pub target: String,
    /// Arguments as the client sent them (shown to the user).
    pub args: Vec<String>,
    /// The same arguments as stored text (Windows quoting; `split_args` gives `args` back).
    pub args_text: String,
}

/// Checks the params of `add_app`. `exists` and `is_remote` are the file checks of the picker.
pub fn validate_add_app(
    params: Value,
    exists: &dyn Fn(&Path) -> bool,
    is_remote: &dyn Fn(&Path) -> bool,
) -> Result<ValidAdd, BridgeError> {
    let params: AddAppParams =
        serde_json::from_value(params).map_err(|e| BridgeError::bad_request(format!("Bad add_app params: {e}")))?;
    let args = params.args.unwrap_or_default();
    match params.kind {
        AddKind::Exe => {
            let path = apps::validate_exe(&params.target, exists, is_remote).map_err(BridgeError::bad_request)?;
            let target = path.to_string_lossy().into_owned();
            let name = if params.name.trim().is_empty() { apps::default_name(&target) } else { params.name };
            let name = apps::clean_name(&name).map_err(BridgeError::bad_request)?;
            if args.iter().any(|a| a.chars().any(char::is_control)) {
                return Err(BridgeError::bad_request("The arguments contain characters that are not allowed"));
            }
            let args_text = apps::clean_args(&join_args(&args)).map_err(BridgeError::bad_request)?;
            Ok(ValidAdd { kind: AddKind::Exe, name, target, args, args_text })
        }
        AddKind::Web => {
            if !args.is_empty() {
                return Err(BridgeError::bad_request("A web app takes no arguments"));
            }
            let target = apps::clean_url(&params.target).map_err(BridgeError::bad_request)?;
            let name = apps::clean_name(&params.name).map_err(BridgeError::bad_request)?;
            Ok(ValidAdd { kind: AddKind::Web, name, target, args, args_text: String::new() })
        }
    }
}

/// Joins an argument list into one text that `split_args` (the Windows rules) splits back into
/// the same list.
pub fn join_args(args: &[String]) -> String {
    args.iter().map(|a| quote_arg(a)).collect::<Vec<_>>().join(" ")
}

fn quote_arg(arg: &str) -> String {
    if !arg.is_empty() && !arg.contains([' ', '\t', '"']) {
        return arg.to_owned();
    }
    let mut out = String::from('"');
    let mut slashes = 0;
    for c in arg.chars() {
        if c == '\\' {
            slashes += 1;
            continue;
        }
        if c == '"' {
            out.extend(std::iter::repeat_n('\\', slashes * 2 + 1));
        } else {
            out.extend(std::iter::repeat_n('\\', slashes));
        }
        out.push(c);
        slashes = 0;
    }
    out.extend(std::iter::repeat_n('\\', slashes * 2));
    out.push('"');
    out
}

/// Whether the list already holds this app (the same rules `add` and `add_web` refuse with).
pub fn is_duplicate(list: &[CustomApp], add: &ValidAdd) -> bool {
    match add.kind {
        AddKind::Exe => list.iter().any(|a| apps::same_exe(&a.exe_path, &add.target)),
        AddKind::Web => list.iter().any(|a| a.kind == "web" && apps::same_url(&a.url, &add.target)),
    }
}

/// Why saving an approved app failed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AddError {
    Duplicate,
    Other(String),
}

impl From<AddError> for BridgeError {
    fn from(error: AddError) -> Self {
        match error {
            AddError::Duplicate => BridgeError::new(codes::DUPLICATE, "That app is already in the list"),
            AddError::Other(message) => BridgeError::internal(message),
        }
    }
}

/// Adds the checked app to the list (the store's own `add` / `add_web`).
pub fn apply_add(list: &mut Vec<CustomApp>, add: &ValidAdd, seed: u128) -> Result<CustomApp, AddError> {
    if is_duplicate(list, add) {
        return Err(AddError::Duplicate);
    }
    match add.kind {
        AddKind::Exe => apps::add(list, &add.name, &add.target, &add.args_text, seed),
        AddKind::Web => apps::add_web(list, &add.name, &add.target, seed),
    }
    .map_err(AddError::Other)
}

/// The waiting request as the approval window sees it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ApprovalRequest {
    pub id: String,
    pub kind: AddKind,
    pub name: String,
    pub target: String,
    pub args: Vec<String>,
    /// Client name from the bridge handshake.
    pub client: String,
    /// Wall clock (ms since the Unix epoch) when the request is dropped.
    pub expires_at_ms: u64,
}

struct Slot {
    request: ApprovalRequest,
    /// `None` once answered; the slot stays until the flow has closed the window (`finish`).
    reply: Option<oneshot::Sender<bool>>,
}

/// At most one request at a time. A request is answered once (`resolve`) and freed by its flow
/// (`finish`) after the window is closed, so a new request never shares a closing window.
pub struct Approvals {
    slot: Mutex<Option<Slot>>,
    next: AtomicU64,
}

impl Approvals {
    pub const fn new() -> Self {
        Self { slot: Mutex::new(None), next: AtomicU64::new(1) }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Option<Slot>> {
        self.slot.lock().unwrap_or_else(|p| p.into_inner())
    }

    /// Starts a request, or `busy` while another one exists. The receiver gets the answer; it sees
    /// a closed channel when the request is dropped unanswered.
    pub fn begin(
        &self,
        add: &ValidAdd,
        client: &str,
        now_ms: u64,
        timeout: Duration,
    ) -> Result<(ApprovalRequest, oneshot::Receiver<bool>), BridgeError> {
        let mut slot = self.lock();
        if slot.is_some() {
            return Err(BridgeError::new(codes::BUSY, "Another app is waiting for approval in yerminal; try again later"));
        }
        let n = self.next.fetch_add(1, Ordering::Relaxed);
        let request = ApprovalRequest {
            id: format!("{now_ms:x}-{n}"),
            kind: add.kind,
            name: add.name.clone(),
            target: add.target.clone(),
            args: add.args.clone(),
            client: client.to_owned(),
            expires_at_ms: now_ms.saturating_add(u64::try_from(timeout.as_millis()).unwrap_or(u64::MAX)),
        };
        let (reply, answer) = oneshot::channel();
        *slot = Some(Slot { request: request.clone(), reply: Some(reply) });
        Ok((request, answer))
    }

    /// The request waiting for an answer (`None` once answered).
    pub fn current(&self) -> Option<ApprovalRequest> {
        self.lock().as_ref().filter(|s| s.reply.is_some()).map(|s| s.request.clone())
    }

    /// Answers the waiting request `id`. An unknown, finished or already answered id is an error.
    pub fn resolve(&self, id: &str, approved: bool) -> Result<(), String> {
        let mut slot = self.lock();
        let reply = slot
            .as_mut()
            .filter(|s| s.request.id == id)
            .and_then(|s| s.reply.take())
            .ok_or_else(|| "No such request is waiting".to_owned())?;
        // The flow may have stopped waiting (timeout); the answer is then moot.
        let _ = reply.send(approved);
        Ok(())
    }

    /// Frees request `id` (its flow is done). Returns whether it was there.
    pub fn finish(&self, id: &str) -> bool {
        let mut slot = self.lock();
        if slot.as_ref().is_some_and(|s| s.request.id == id) {
            *slot = None;
            return true;
        }
        false
    }
}

impl Default for Approvals {
    fn default() -> Self {
        Self::new()
    }
}

/// The approval commands answer the approval window only.
pub fn approval_window_only(label: &str) -> Result<(), String> {
    if label == APPROVAL_WINDOW {
        Ok(())
    } else {
        Err("Only the approval window may do this".to_owned())
    }
}

/// What `add_app` needs from the app. Implemented by `tauri::AppHandle`; tests use a fake.
pub trait ApprovalHost: BridgeContext {
    fn approvals(&self) -> &Approvals;
    fn approval_timeout(&self) -> Duration {
        APPROVAL_TIMEOUT
    }
    fn now_ms(&self) -> u64 {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
            .unwrap_or(0)
    }
    fn file_exists(&self, path: &Path) -> bool {
        path.is_file()
    }
    fn is_remote(&self, path: &Path) -> bool {
        apps::is_remote_drive(path)
    }
    /// Tells the approval window that the waiting request changed.
    fn approval_changed(&self);
    /// Opens (and focuses) the approval window for request `id`. Closing it by hand must answer
    /// `id` as cancelled.
    fn open_approval_window(&self, id: &str) -> Result<(), String>;
    fn close_approval_window(&self);
    /// Saves the approved app. Returns the new entry and the whole list.
    fn save_app(&self, add: &ValidAdd) -> Result<(AppInfo, Vec<AppInfo>), AddError>;
    /// Tells the page the list changed.
    fn apps_changed(&self, apps: &[AppInfo]);
}

/// Registers `add_app`.
pub fn register_add_app<C: ApprovalHost>(registry: &mut MethodRegistry<C>) {
    registry.register(ADD_APP, add_app::<C>);
}

/// `add_app`: checks, asks the user, saves on approval. See the module documentation.
pub async fn add_app<C: ApprovalHost>(ctx: C, params: Value) -> MethodResult {
    if !cfg!(windows) {
        return Err(BridgeError::new(codes::UNSUPPORTED_PLATFORM, "Adding apps is available on Windows only"));
    }
    let client = super::current_client();
    let probe = ctx.clone();
    let (add, list) = tokio::task::spawn_blocking(move || {
        let add = validate_add_app(params, &|p| probe.file_exists(p), &|p| probe.is_remote(p))?;
        let list = probe
            .custom_apps()
            .map_err(|e| BridgeError::internal(format!("Cannot read the app list: {e}")))?;
        Ok::<_, BridgeError>((add, list))
    })
    .await
    .map_err(|_| BridgeError::internal("Checking the app failed"))??;
    if is_duplicate(&list, &add) {
        return Err(AddError::Duplicate.into());
    }

    let timeout = ctx.approval_timeout();
    let (request, answer) = ctx.approvals().begin(&add, &client, ctx.now_ms(), timeout)?;
    let id = request.id;
    ctx.approval_changed();
    let opener = ctx.clone();
    let window_id = id.clone();
    let opened = tokio::task::spawn_blocking(move || opener.open_approval_window(&window_id))
        .await
        .unwrap_or_else(|_| Err("Opening the approval window failed".to_owned()));
    let decision = match opened {
        Ok(()) => tokio::time::timeout(timeout, answer).await,
        Err(e) => {
            ctx.approvals().finish(&id);
            ctx.approval_changed();
            return Err(BridgeError::internal(format!("Cannot open the approval window: {e}")));
        }
    };
    // A timeout leaves the request unanswered: answer it so the window cannot approve it late.
    let _ = ctx.approvals().resolve(&id, false);
    ctx.approval_changed();
    let closer = ctx.clone();
    let _ = tokio::task::spawn_blocking(move || closer.close_approval_window()).await;
    ctx.approvals().finish(&id);

    match decision {
        Ok(Ok(true)) => {}
        Ok(_) => {
            return Err(BridgeError::new(codes::REJECTED, "The user cancelled adding the app").with("reason", "cancelled"))
        }
        Err(_) => {
            return Err(BridgeError::new(codes::REJECTED, "Nobody approved the app in time").with("reason", "timeout"))
        }
    }

    let saver = ctx.clone();
    let (app, all) = tokio::task::spawn_blocking(move || saver.save_app(&add))
        .await
        .map_err(|_| BridgeError::internal("Saving the app failed"))??;
    ctx.apps_changed(&all);
    Ok(json!({ "app": app }))
}
