use super::*;

pub const STORE_FILE: &str = "app-panel-apps.json";
pub const MAX_NAME_LEN: usize = 60;
pub const MAX_ARGS_LEN: usize = 1024;
pub(crate) const CUSTOM_KIND: &str = "custom";
pub(crate) const CUSTOM_PREFIX: &str = "custom-";

/// How a hosted browser app window shows its top: with its own caption (the whole window sits on
/// the dock box, like a window moved into it), or cropped so only the page shows.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum WindowMode {
    #[default]
    Caption,
    Crop,
}

/// A ready-made app: a site shown in the user's browser as an `--app` window.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BuiltinApp {
    pub id: &'static str,
    pub name: &'static str,
    pub url: &'static str,
    /// How the app's window title ends (or equals): picks the new window out of the ones a launch opens.
    pub title_hint: &'static str,
    /// How its window is hosted (caption shown by default; cropping is the other mode).
    pub mode: WindowMode,
}

pub const BUILTIN_APPS: [BuiltinApp; 3] = [
    BuiltinApp {
        id: "youtube-music",
        name: "YouTube Music",
        url: "https://music.youtube.com",
        title_hint: "YouTube Music",
        mode: WindowMode::Caption,
    },
    BuiltinApp {
        id: "youtube",
        name: "YouTube",
        url: "https://www.youtube.com",
        title_hint: "YouTube",
        mode: WindowMode::Caption,
    },
    BuiltinApp {
        id: "x",
        name: "X",
        url: "https://x.com",
        title_hint: "X",
        mode: WindowMode::Caption,
    },
];

pub fn builtin(id: &str) -> Option<&'static BuiltinApp> {
    BUILTIN_APPS.iter().find(|app| app.id == id)
}

/// A user app: a local executable started with the stored arguments (plain text, may be empty).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CustomApp {
    pub id: String,
    pub name: String,
    pub exe_path: String,
    pub kind: String,
    /// Older store files have no such field: they start without arguments.
    #[serde(default)]
    pub args: String,
}

/// What the page sees of an app: id, display name, kind, the arguments (text the page itself
/// typed) and the executable's file name. Never the path.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct AppInfo {
    pub id: String,
    pub name: String,
    pub kind: &'static str,
    pub args: String,
    pub exe_name: String,
}

/// What a registered id launches.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Launch {
    Browser(&'static BuiltinApp),
    Custom(CustomApp),
}

pub fn list_all(custom: &[CustomApp]) -> Vec<AppInfo> {
    let ready = BUILTIN_APPS.iter().map(|a| AppInfo {
        id: a.id.to_owned(),
        name: a.name.to_owned(),
        kind: "builtin",
        args: String::new(),
        exe_name: String::new(),
    });
    let own = custom.iter().map(|a| AppInfo {
        id: a.id.clone(),
        name: a.name.clone(),
        kind: CUSTOM_KIND,
        args: a.args.clone(),
        exe_name: Path::new(&a.exe_path)
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default(),
    });
    ready.chain(own).collect()
}

/// Registered ids only: a ready-made id or a saved custom id. Anything else (a path, a url) is refused.
pub fn resolve(id: &str, custom: &[CustomApp]) -> Result<Launch, String> {
    if let Some(app) = builtin(id) {
        return Ok(Launch::Browser(app));
    }
    custom
        .iter()
        .find(|a| a.id == id)
        .cloned()
        .map(Launch::Custom)
        .ok_or_else(|| "Unknown app".to_owned())
}

// ---------------------------------------------------------------------------
// Path and name checks
// ---------------------------------------------------------------------------
