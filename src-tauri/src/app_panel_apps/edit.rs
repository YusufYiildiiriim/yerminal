use super::*;

pub(crate) fn same_exe(a: &str, b: &str) -> bool {
    crate::app_panel::same_path(a, b)
}

// ---------------------------------------------------------------------------
// List operations
// ---------------------------------------------------------------------------

/// `seed` makes the id (the caller passes the clock); a taken id moves on to the next number.
pub(crate) fn new_id(existing: &[CustomApp], seed: u128) -> String {
    let mut n = seed;
    loop {
        let id = format!("{CUSTOM_PREFIX}{n:x}");
        if !existing.iter().any(|a| a.id == id) && builtin(&id).is_none() {
            return id;
        }
        n = n.wrapping_add(1);
    }
}

pub fn add(
    list: &mut Vec<CustomApp>,
    name: &str,
    exe_path: &str,
    args: &str,
    seed: u128,
) -> Result<CustomApp, String> {
    let name = clean_name(name)?;
    let args = clean_args(args)?;
    check_exe_syntax(exe_path)?;
    if list.iter().any(|a| same_exe(&a.exe_path, exe_path)) {
        return Err("That app is already in the list".to_owned());
    }
    let app = CustomApp {
        id: new_id(list, seed),
        name,
        exe_path: exe_path.to_owned(),
        kind: CUSTOM_KIND.to_owned(),
        args,
    };
    list.push(app.clone());
    Ok(app)
}

/// Changes the name and the arguments of a saved app. The executable path is never touched: to
/// point an entry at another file, remove it and add it again through the file picker.
pub fn update(list: &mut [CustomApp], id: &str, name: &str, args: &str) -> Result<(), String> {
    let name = clean_name(name)?;
    let args = clean_args(args)?;
    let app = list.iter_mut().find(|a| a.id == id).ok_or("Unknown app")?;
    app.name = name;
    app.args = args;
    Ok(())
}

pub fn remove(list: &mut Vec<CustomApp>, id: &str) -> Result<CustomApp, String> {
    let index = list.iter().position(|a| a.id == id).ok_or("Unknown app")?;
    Ok(list.remove(index))
}

/// The path picked by the file dialog, waiting for the page to name it. Only the newest pick is kept.
#[derive(Debug, Default)]
pub struct Pending(pub(crate) Option<String>);

impl Pending {
    pub fn set(&mut self, path: String) {
        self.0 = Some(path);
    }

    pub fn take(&mut self) -> Option<String> {
        self.0.take()
    }
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------
