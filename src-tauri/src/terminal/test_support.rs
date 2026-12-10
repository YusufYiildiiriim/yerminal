use std::{
    io::{Read, Write},
    sync::{Arc, Mutex},
};

use portable_pty::{native_pty_system, Child, PtySize};

use super::attention::SessionAttention;
use super::input::InputQueue;
use super::output::{OutputSink, SessionOutput, TerminalOutputBatch};
use super::reader::{run_output_reader, OutputGate};
use super::job::ProcessJob;
use super::session::TerminalSession;
#[cfg(windows)]
use std::{
    process::{Child as ProcessChild, Command, Stdio},
    time::{Duration, Instant},
};
#[cfg(windows)]
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};

#[derive(Debug)]
pub(super) struct FakeChild {
    pub(super) exited: bool,
    pub(super) try_wait_fails: bool,
}

impl portable_pty::ChildKiller for FakeChild {
    fn kill(&mut self) -> std::io::Result<()> {
        self.exited = true;
        Ok(())
    }

    fn clone_killer(&self) -> Box<dyn portable_pty::ChildKiller + Send + Sync> {
        Box::new(FakeChild {
            exited: self.exited,
            try_wait_fails: self.try_wait_fails,
        })
    }
}

impl Child for FakeChild {
    fn try_wait(&mut self) -> std::io::Result<Option<portable_pty::ExitStatus>> {
        if self.try_wait_fails {
            return Err(std::io::Error::other("transient wait failure"));
        }
        Ok(self
            .exited
            .then(|| portable_pty::ExitStatus::with_exit_code(0)))
    }

    fn wait(&mut self) -> std::io::Result<portable_pty::ExitStatus> {
        self.exited = true;
        Ok(portable_pty::ExitStatus::with_exit_code(0))
    }

    fn process_id(&self) -> Option<u32> {
        None
    }

    #[cfg(windows)]
    fn as_raw_handle(&self) -> Option<std::os::windows::io::RawHandle> {
        None
    }
}

/// A session backed by a real (child-less) PTY and a fake child process,
/// so lifecycle logic can be tested without an AppHandle.
pub(super) fn fake_session(exited: bool) -> Arc<TerminalSession> {
    fake_session_with(
        FakeChild {
            exited,
            try_wait_fails: false,
        },
        None,
    )
}

pub(super) fn fake_session_with(
    child: impl Child + Sync + 'static,
    writer: Option<Box<dyn Write + Send>>,
) -> Arc<TerminalSession> {
    fake_session_with_job(child, writer, None)
}

pub(super) fn fake_session_with_job(
    child: impl Child + Sync + 'static,
    writer: Option<Box<dyn Write + Send>>,
    job: Option<ProcessJob>,
) -> Arc<TerminalSession> {
    let pair = native_pty_system()
        .openpty(PtySize::default())
        .expect("open test pty");
    let writer = match writer {
        Some(writer) => writer,
        None => pair.master.take_writer().expect("take test pty writer"),
    };
    Arc::new(TerminalSession {
        process_id: None,
        process_start_time: None,
        shell: "Fake".to_owned(),
        working_directory: "fake-cwd".to_owned(),
        pty_input: InputQueue::spawn(writer).expect("start test input worker"),
        master: Mutex::new(pair.master),
        child: Mutex::new(Box::new(child)),
        output: SessionOutput::new("fake"),
        output_gate: Arc::new(OutputGate::new()),
        attention: Arc::new(SessionAttention::new(false)),
        job,
    })
}

/// One-shot gate that a test opens to let a `GatedChild` exit.
#[derive(Debug, Default)]
pub(super) struct ExitGate {
    open: Mutex<bool>,
    changed: std::sync::Condvar,
}

impl ExitGate {
    pub(super) fn open(&self) {
        *self
            .open
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = true;
        self.changed.notify_all();
    }

    fn is_open(&self) -> bool {
        *self
            .open
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Blocks until the gate opens or `limit` passes, so a broken test cannot hang forever.
    fn wait_open(&self, limit: std::time::Duration) {
        let deadline = std::time::Instant::now() + limit;
        let mut open = self
            .open
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        while !*open {
            let now = std::time::Instant::now();
            if now >= deadline {
                return;
            }
            open = self
                .changed
                .wait_timeout(open, deadline - now)
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .0;
        }
    }
}

/// A child that exits only once `gate` opens, standing in for a process that is
/// slow to die. Every kill, wait and try_wait is logged with the calling thread's name.
#[derive(Clone, Debug)]
pub(super) struct GatedChild {
    pub(super) label: String,
    pub(super) gate: Arc<ExitGate>,
    pub(super) log: Arc<Mutex<Vec<String>>>,
}

impl GatedChild {
    fn note(&self, operation: &str) {
        let thread = std::thread::current()
            .name()
            .unwrap_or("unnamed")
            .to_owned();
        self.log
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .push(format!("{operation} @{thread} {}", self.label));
    }
}

impl portable_pty::ChildKiller for GatedChild {
    fn kill(&mut self) -> std::io::Result<()> {
        self.note("kill");
        Ok(())
    }

    fn clone_killer(&self) -> Box<dyn portable_pty::ChildKiller + Send + Sync> {
        Box::new(self.clone())
    }
}

impl Child for GatedChild {
    fn try_wait(&mut self) -> std::io::Result<Option<portable_pty::ExitStatus>> {
        self.note("try_wait");
        Ok(self
            .gate
            .is_open()
            .then(|| portable_pty::ExitStatus::with_exit_code(0)))
    }

    fn wait(&mut self) -> std::io::Result<portable_pty::ExitStatus> {
        self.note("wait");
        self.gate.wait_open(std::time::Duration::from_secs(10));
        Ok(portable_pty::ExitStatus::with_exit_code(0))
    }

    fn process_id(&self) -> Option<u32> {
        None
    }

    #[cfg(windows)]
    fn as_raw_handle(&self) -> Option<std::os::windows::io::RawHandle> {
        None
    }
}

/// A PTY writer that blocks its first write until released, standing in
/// for a shell that is not draining its input. Every byte written is recorded.
pub(super) struct BlockingWriter {
    pub(super) entered: std::sync::mpsc::Sender<()>,
    pub(super) release: std::sync::mpsc::Receiver<()>,
    pub(super) blocked_once: bool,
    pub(super) written: Arc<Mutex<Vec<u8>>>,
}

impl Write for BlockingWriter {
    fn write(&mut self, buffer: &[u8]) -> std::io::Result<usize> {
        if !self.blocked_once {
            self.blocked_once = true;
            let _ = self.entered.send(());
            let _ = self
                .release
                .recv_timeout(std::time::Duration::from_secs(10));
        }
        self.written
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .extend_from_slice(buffer);
        Ok(buffer.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

/// A PTY writer that never blocks and records every byte written.
pub(super) struct RecordingWriter {
    pub(super) written: Arc<Mutex<Vec<u8>>>,
}

impl Write for RecordingWriter {
    fn write(&mut self, buffer: &[u8]) -> std::io::Result<usize> {
        self.written
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .extend_from_slice(buffer);
        Ok(buffer.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

/// A PTY writer whose every write fails, as after the shell has gone away.
pub(super) struct FailingWriter;

impl Write for FailingWriter {
    fn write(&mut self, _buffer: &[u8]) -> std::io::Result<usize> {
        Err(std::io::Error::other("pty gone"))
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

/// Wraps a writer and reports on `dropped` when it is dropped, so tests can
/// observe whether the thread that owns it has ended.
pub(super) struct DropNotice<W: Write> {
    pub(super) inner: W,
    pub(super) dropped: std::sync::mpsc::Sender<()>,
}

impl<W: Write> Write for DropNotice<W> {
    fn write(&mut self, buffer: &[u8]) -> std::io::Result<usize> {
        self.inner.write(buffer)
    }

    fn flush(&mut self) -> std::io::Result<()> {
        self.inner.flush()
    }
}

impl<W: Write> Drop for DropNotice<W> {
    fn drop(&mut self) {
        let _ = self.dropped.send(());
    }
}

/// Records output and exit notifications in delivery order, as the frontend sees them.
struct LogSink {
    events: Arc<Mutex<Vec<String>>>,
}

impl OutputSink for LogSink {
    fn deliver(&self, batch: TerminalOutputBatch) -> Result<(), String> {
        // The exit message is logged by the reader's exit callback, not as output.
        if batch.exited {
            return Ok(());
        }
        self.events
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .push(format!("output:{}", batch.data));
        Ok(())
    }
}

/// Runs a reader over `output` with a recording sink attached and returns the
/// events in delivery order, exit included.
pub(super) fn collect_reader_events(
    reader: &mut dyn Read,
    output: &Arc<SessionOutput>,
    gate: &OutputGate,
) -> Vec<String> {
    output.spawn_flusher().expect("start test flusher");
    let events = Arc::new(Mutex::new(Vec::new()));
    let _ = output.attach(
        1,
        Arc::new(LogSink {
            events: Arc::clone(&events),
        }),
    );
    let exit_events = Arc::clone(&events);
    run_output_reader(reader, output, gate, |_| {}, move || {
        exit_events
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .push("exited".to_owned());
    });
    let collected = events
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .clone();
    collected
}

/// Yields one chunk, then runs `on_second_read` (simulating `close`
/// happening while the reader is blocked) and yields a trailing chunk.
pub(super) struct InterleavedReader<F: FnMut()> {
    pub(super) reads: usize,
    pub(super) on_second_read: F,
}

impl<F: FnMut()> Read for InterleavedReader<F> {
    fn read(&mut self, buffer: &mut [u8]) -> std::io::Result<usize> {
        self.reads += 1;
        let chunk: &[u8] = match self.reads {
            1 => b"before",
            2 => {
                (self.on_second_read)();
                b"after"
            }
            _ => b"",
        };
        buffer[..chunk.len()].copy_from_slice(chunk);
        Ok(chunk.len())
    }
}

/// A real `cmd` shell with a `ping` grandchild, for Windows job tests. Dropping
/// it kills the shell and every `ping` it started.
#[cfg(windows)]
pub(super) struct ProcessTree {
    shell: ProcessChild,
    grandchildren: Vec<u32>,
}

#[cfg(windows)]
impl ProcessTree {
    pub(super) fn start() -> Self {
        let shell = Command::new("cmd")
            .args(["/C", "ping -n 30 127.0.0.1 >nul"])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("start cmd shell");
        Self {
            shell,
            grandchildren: Vec::new(),
        }
    }

    pub(super) fn shell_pid(&self) -> u32 {
        self.shell.id()
    }

    /// Polls until a `ping` child of the shell appears and records it for cleanup.
    pub(super) fn grandchild_started(&mut self, limit: Duration) -> bool {
        let deadline = Instant::now() + limit;
        loop {
            let pings = ping_children(self.shell.id());
            if !pings.is_empty() {
                self.grandchildren.extend(pings);
                return true;
            }
            if Instant::now() >= deadline {
                return false;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    /// Polls until the shell and every recorded grandchild have exited.
    pub(super) fn all_gone(&mut self, limit: Duration) -> bool {
        let deadline = Instant::now() + limit;
        loop {
            let shell_gone = matches!(self.shell.try_wait(), Ok(Some(_)));
            let grandchildren_gone = self.grandchildren.iter().all(|pid| !process_alive(*pid));
            if shell_gone && grandchildren_gone {
                return true;
            }
            if Instant::now() >= deadline {
                return false;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
    }
}

#[cfg(windows)]
impl Drop for ProcessTree {
    fn drop(&mut self) {
        // Snapshot the children while the shell is still alive to name them.
        let mut pids = self.grandchildren.clone();
        pids.extend(ping_children(self.shell.id()));
        let _ = self.shell.kill();
        let _ = self.shell.wait();
        for pid in pids {
            kill_process(pid);
        }
    }
}

#[cfg(windows)]
fn snapshot() -> System {
    let mut system = System::new().expect("read process table");
    system.refresh_processes_specifics(
        ProcessesToUpdate::All,
        true,
        ProcessRefreshKind::nothing(),
    );
    system
}

#[cfg(windows)]
fn ping_children(parent: u32) -> Vec<u32> {
    snapshot()
        .processes()
        .iter()
        .filter(|(_, process)| {
            process.parent() == Some(Pid::from_u32(parent))
                && process
                    .name()
                    .to_string_lossy()
                    .to_ascii_lowercase()
                    .contains("ping")
        })
        .map(|(pid, _)| pid.as_u32())
        .collect()
}

#[cfg(windows)]
fn process_alive(pid: u32) -> bool {
    snapshot().process(Pid::from_u32(pid)).is_some()
}

#[cfg(windows)]
fn kill_process(pid: u32) {
    if let Some(process) = snapshot().process(Pid::from_u32(pid)) {
        process.kill();
    }
}

