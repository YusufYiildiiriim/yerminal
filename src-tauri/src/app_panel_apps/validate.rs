use super::*;

/// Syntax of an acceptable executable path: absolute on a drive letter (`C:\` or `C:/`), no
/// network, device or `\\?\` form, no `.`/`..` segment, no stream suffix, no wildcard or control
/// character, and the file name ends in `.exe`.
pub fn check_exe_syntax(raw: &str) -> Result<(), String> {
    const NOT_ABSOLUTE: &str = "Choose an .exe file on a local drive";
    let bytes = raw.as_bytes();
    let drive_root = bytes.len() >= 3
        && bytes[0].is_ascii_alphabetic()
        && bytes[1] == b':'
        && (bytes[2] == b'\\' || bytes[2] == b'/');
    if !drive_root {
        return Err(NOT_ABSOLUTE.to_owned());
    }
    if raw.chars().any(|c| c.is_control() || "<>\"|?*".contains(c)) || raw[2..].contains(':') {
        return Err("The path contains characters that are not allowed".to_owned());
    }
    let segments: Vec<&str> = raw[3..].split(['\\', '/']).collect();
    if segments.iter().any(|s| {
        *s == "." || *s == ".." || (!s.is_empty() && (s.ends_with(' ') || s.ends_with('.')))
    }) {
        return Err("The path must not contain relative parts".to_owned());
    }
    let file = segments.last().copied().unwrap_or("");
    if file.len() <= 4 || !file.to_ascii_lowercase().ends_with(".exe") {
        return Err("Choose an .exe file".to_owned());
    }
    Ok(())
}

/// Full check of a picked path: syntax, a local (not network) drive, and the file exists.
pub fn validate_exe(
    raw: &str,
    exists: &dyn Fn(&Path) -> bool,
    is_remote: &dyn Fn(&Path) -> bool,
) -> Result<PathBuf, String> {
    check_exe_syntax(raw)?;
    let path = PathBuf::from(raw);
    if is_remote(&path) {
        return Err("Apps on a network drive cannot be added".to_owned());
    }
    if !exists(&path) {
        return Err("That file does not exist".to_owned());
    }
    Ok(path)
}

/// Check of a stored path right before it is started.
pub fn revalidate(raw: &str) -> Result<PathBuf, String> {
    validate_exe(raw, &|p| p.is_file(), &is_remote_drive)
}

/// Suggested display name: the file name without `.exe`.
pub fn default_name(exe_path: &str) -> String {
    Path::new(exe_path)
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default()
}

/// A web app address: trimmed, http or https with a host, at most `MAX_URL_LEN` characters, no
/// control character or space.
pub fn clean_url(raw: &str) -> Result<String, String> {
    let url = raw.trim();
    if url.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("The address contains characters that are not allowed".to_owned());
    }
    if url.chars().count() > MAX_URL_LEN {
        return Err(format!(
            "The address is longer than {MAX_URL_LEN} characters"
        ));
    }
    let lower = url.to_ascii_lowercase();
    let rest = lower
        .strip_prefix("http://")
        .or_else(|| lower.strip_prefix("https://"))
        .ok_or("The address must start with http:// or https://")?;
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    if host.is_empty() || host.starts_with('@') || host.starts_with(':') {
        return Err("The address has no host".to_owned());
    }
    Ok(url.to_owned())
}

pub fn clean_name(raw: &str) -> Result<String, String> {
    let name = raw.trim();
    if name.is_empty() {
        return Err("Enter a name for the app".to_owned());
    }
    if name.chars().any(char::is_control) {
        return Err("The name contains characters that are not allowed".to_owned());
    }
    if name.chars().count() > MAX_NAME_LEN {
        return Err(format!("The name is longer than {MAX_NAME_LEN} characters"));
    }
    Ok(name.to_owned())
}

/// Arguments are plain text typed by the user: trimmed, at most `MAX_ARGS_LEN` characters, and
/// free of line breaks, NUL and any other control character (a tab included: words are split by spaces).
pub fn clean_args(raw: &str) -> Result<String, String> {
    let args = raw.trim();
    if args.chars().any(char::is_control) {
        return Err("The arguments contain characters that are not allowed".to_owned());
    }
    if args.chars().count() > MAX_ARGS_LEN {
        return Err(format!(
            "The arguments are longer than {MAX_ARGS_LEN} characters"
        ));
    }
    Ok(args.to_owned())
}

/// Splits the argument text into an argument list by the Windows command line rules
/// (`CommandLineToArgvW`): spaces and tabs separate words outside double quotes; a quote toggles
/// grouping and is dropped; `2n` backslashes before a quote give `n` backslashes (the quote then
/// toggles), `2n+1` give `n` backslashes and a literal quote; backslashes elsewhere are literal;
/// two quotes inside a quoted part make one literal quote. No shell is involved: `&`, `|`, `;`,
/// `$env:X`, `%X%` and backticks are ordinary characters.
pub fn split_args(text: &str) -> Vec<String> {
    let chars: Vec<char> = text.chars().collect();
    let mut out: Vec<String> = Vec::new();
    let mut word = String::new();
    let mut started = false;
    let mut quoted = false;
    let mut i = 0;
    while i < chars.len() {
        match chars[i] {
            '\\' => {
                let mut slashes = 0;
                while i < chars.len() && chars[i] == '\\' {
                    slashes += 1;
                    i += 1;
                }
                started = true;
                if i < chars.len() && chars[i] == '"' {
                    word.extend(std::iter::repeat_n('\\', slashes / 2));
                    if slashes % 2 == 1 {
                        word.push('"');
                        i += 1;
                    }
                    // an even count leaves the quote to the next round, where it toggles
                } else {
                    word.extend(std::iter::repeat_n('\\', slashes));
                }
            }
            '"' => {
                started = true;
                if quoted && chars.get(i + 1) == Some(&'"') {
                    word.push('"');
                    i += 2;
                } else {
                    quoted = !quoted;
                    i += 1;
                }
            }
            c if (c == ' ' || c == '\t') && !quoted => {
                if started {
                    out.push(std::mem::take(&mut word));
                    started = false;
                }
                i += 1;
            }
            c => {
                started = true;
                word.push(c);
                i += 1;
            }
        }
    }
    if started {
        out.push(word);
    }
    out
}
