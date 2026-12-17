//! A host for tests: a temporary app data folder, a list of known app ids and a record of the
//! events it was asked to emit.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use serde_json::Value;

use crate::design::launch::{LaunchError, LaunchSpec, Started};
use crate::design::model::{Item, Op, Target, TargetKind, WindowSize};
use crate::design::DesignHost;

#[derive(Clone)]
pub(crate) struct FakeHost {
    dir: Arc<tempfile::TempDir>,
    events: Arc<Mutex<Vec<(String, Value)>>>,
    pub apps: Vec<String>,
    /// What `launch` answers; none: the platform cannot start programs.
    pub launcher: Option<fn(&LaunchSpec) -> Result<Started, LaunchError>>,
    /// The programs `launch` was asked to start.
    pub launches: Arc<Mutex<Vec<LaunchSpec>>>,
}

impl FakeHost {
    pub fn new() -> Self {
        Self { dir: Arc::new(tempfile::tempdir().expect("tempdir")), events: Arc::default(), apps: vec!["notepad".into()], launcher: None, launches: Arc::default() }
    }

    pub fn data(&self) -> PathBuf {
        self.dir.path().join("data")
    }

    /// A project folder (a git root) of its own under the temporary folder.
    pub fn project(&self, name: &str) -> PathBuf {
        let root = self.dir.path().join(name);
        std::fs::create_dir_all(root.join(".git")).expect("project folder");
        root
    }

    /// The events emitted so far.
    pub fn events(&self) -> Vec<(String, Value)> {
        self.events.lock().unwrap().clone()
    }

    pub fn events_named(&self, name: &str) -> Vec<Value> {
        self.events().into_iter().filter(|(n, _)| n == name).map(|(_, p)| p).collect()
    }
}

impl DesignHost for FakeHost {
    fn data_dir(&self) -> Result<PathBuf, String> {
        Ok(self.data())
    }

    fn emit(&self, event: &str, payload: Value) {
        self.events.lock().unwrap().push((event.to_owned(), payload));
    }

    fn launch(&self, spec: &LaunchSpec) -> Result<Started, LaunchError> {
        self.launches.lock().unwrap().push(spec.clone());
        match self.launcher {
            Some(launcher) => launcher(spec),
            None => Err(LaunchError::Unsupported("No launching in tests".into())),
        }
    }

    fn app_exists(&self, id: &str) -> bool {
        self.apps.iter().any(|a| a == id)
    }
}

pub(crate) fn target() -> Target {
    Target {
        app_id: "notepad".into(),
        app_name: "Notepad".into(),
        title: "Untitled - Notepad".into(),
        kind: TargetKind::Builtin,
        exe_name: Some("notepad.exe".into()),
        url: None,
        screen: Some("main".into()),
        window: WindowSize { width: 800, height: 600 },
    }
}

pub(crate) fn item(op: Op) -> Item {
    Item {
        id: String::new(),
        el: Some("E1".into()),
        area: None,
        label: None,
        comment: None,
        part: None,
        status: Default::default(),
        source_ref: None,
        stale: None,
        op,
    }
}

pub(crate) fn comment_item(text: &str) -> Item {
    let mut item = item(Op::Comment {});
    item.comment = Some(text.into());
    item
}

pub(crate) fn json_item(value: Value) -> Result<Item, serde_json::Error> {
    serde_json::from_value(value)
}

pub(crate) fn write_file(root: &Path, relative: &str, text: &str) {
    let path = root.join(relative);
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, text).unwrap();
}
