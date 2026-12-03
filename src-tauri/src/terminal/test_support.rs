use std::{
    io::{Read, Write},
    sync::{Arc, Mutex},
};

use portable_pty::{native_pty_system, Child, PtySize};

use super::history::TerminalOutputHistory;
use super::reader::{run_output_reader, OutputGate, ReaderEvent};
use super::session::TerminalSession;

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
    child: FakeChild,
    writer: Option<Box<dyn Write + Send>>,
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
        writer: Mutex::new(writer),
        master: Mutex::new(pair.master),
        child: Mutex::new(Box::new(child)),
        output_history: Arc::new(Mutex::new(TerminalOutputHistory::default())),
        output_gate: Arc::new(OutputGate::new()),
    })
}

pub(super) fn collect_reader_events(reader: &mut dyn Read, gate: &OutputGate) -> Vec<String> {
    let history = Mutex::new(TerminalOutputHistory::default());
    let mut events = Vec::new();
    run_output_reader("s1", reader, &history, gate, |event| {
        events.push(match event {
            ReaderEvent::Output(output) => format!("output:{}", output.data),
            ReaderEvent::Exited => "exited".to_owned(),
        })
    });
    events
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

