//! Input checks for remote names, URLs and GitHub repository names. Pure functions, no I/O.

use super::{REMOTE_NAME_MAX, REMOTE_URL_MAX};

/// A remote name is a plain word: letters, digits, `.`, `_` or `-`, starting with a letter or digit.
pub fn validate_remote_name(name: &str) -> Result<(), String> {
    let plain = !name.is_empty()
        && name.len() <= REMOTE_NAME_MAX
        && name.as_bytes()[0].is_ascii_alphanumeric()
        && name.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-'))
        && !name.contains("..");
    if plain {
        Ok(())
    } else {
        Err("Remote name: use letters, digits, '.', '_' or '-', starting with a letter or digit".to_owned())
    }
}

fn starts_alphanumeric(text: &str) -> bool {
    text.as_bytes().first().is_some_and(|byte| byte.is_ascii_alphanumeric())
}

fn is_host(text: &str) -> bool {
    starts_alphanumeric(text) && text.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-'))
}

fn is_user(text: &str) -> bool {
    starts_alphanumeric(text) && text.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-'))
}

/// `host[:port]/path`: the part of an https or ssh URL after the scheme (and user).
fn is_authority_and_path(rest: &str) -> bool {
    let Some((authority, path)) = rest.split_once('/') else {
        return false;
    };
    if path.is_empty() {
        return false;
    }
    let host = match authority.split_once(':') {
        Some((host, port)) => {
            let port_ok = !port.is_empty() && port.len() <= 5 && port.bytes().all(|byte| byte.is_ascii_digit());
            if !port_ok {
                return false;
            }
            host
        }
        None => authority,
    };
    is_host(host)
}

/// True for `https://host/path`, `ssh://[user@]host[:port]/path` and scp-style `user@host:path` (e.g. `git@host:path`).
fn has_supported_shape(url: &str) -> bool {
    if let Some(rest) = url.strip_prefix("https://") {
        is_authority_and_path(rest)
    } else if let Some(rest) = url.strip_prefix("ssh://") {
        match rest.split_once('@') {
            Some((user, after)) => is_user(user) && is_authority_and_path(after),
            None => is_authority_and_path(rest),
        }
    } else {
        url.split_once('@').is_some_and(|(user, after)| {
            is_user(user) && after.split_once(':').is_some_and(|(host, path)| is_host(host) && !path.is_empty())
        })
    }
}

/// Rejects empty, oversized, whitespace or control-character values, anything starting with `-` (it would be read as
/// a git option), and every form other than https, ssh:// or scp-style.
pub fn validate_remote_url(url: &str) -> Result<(), String> {
    let plain = !url.is_empty()
        && url.len() <= REMOTE_URL_MAX
        && !url.starts_with('-')
        && !url.chars().any(|c| c.is_whitespace() || c.is_control())
        && has_supported_shape(url);
    if plain {
        Ok(())
    } else {
        Err("Remote URL: use https://host/path, ssh://[user@]host[:port]/path or git@host:path".to_owned())
    }
}

/// GitHub repository names: ASCII letters, digits, `.`, `_`, `-`. Not `.` or `..`, not starting with `-`.
pub fn validate_repo_name(name: &str) -> Result<(), String> {
    let plain = !name.is_empty()
        && name.len() <= 100
        && !name.starts_with('-')
        && name != "."
        && name != ".."
        && name.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-'));
    if plain {
        Ok(())
    } else {
        Err("Repository name: use letters, digits, '.', '_' or '-' (no spaces or '/')".to_owned())
    }
}
