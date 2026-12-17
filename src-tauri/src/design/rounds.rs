//! The round store: `rounds.json` of one project. Every function takes the app data folder and
//! the project key, holds [`super::DESIGN_LOCK`] for its whole read-modify-write and returns the
//! result by value.

use std::path::Path;

use serde::{Deserialize, Serialize};

use super::model::{
    check_text, prepare_items, validate_image, validate_target, Item, ItemStatus, Round, RoundStatus, Target, MAX_ROUNDS,
};
use super::{lock, now, read_json, rounds_file, write_json, DesignError};

#[derive(Debug, Serialize, Deserialize)]
struct RoundsFile {
    version: u32,
    /// The number the next round gets (numbers are never reused, even after old rounds are dropped).
    #[serde(default)]
    next_n: u32,
    #[serde(default)]
    rounds: Vec<Round>,
}

impl RoundsFile {
    fn empty() -> Self {
        Self { version: 1, next_n: 1, rounds: Vec::new() }
    }
}

fn load(data_dir: &Path, key: &str) -> Result<RoundsFile, DesignError> {
    Ok(read_json::<RoundsFile>(&rounds_file(data_dir, key))?.unwrap_or_else(RoundsFile::empty))
}

fn save(data_dir: &Path, key: &str, file: &RoundsFile) -> Result<(), DesignError> {
    write_json(&rounds_file(data_dir, key), file)
}

fn find(file: &mut RoundsFile, n: u32) -> Result<&mut Round, DesignError> {
    file.rounds.iter_mut().find(|r| r.n == n).ok_or_else(|| DesignError::NotFound(format!("There is no design round #{n}")))
}

/// Saves a new open round and returns it. `image` is stored as given (already chosen by the user).
pub fn submit_round(
    data_dir: &Path,
    key: &str,
    target: Target,
    items: Vec<Item>,
    image: Option<String>,
) -> Result<Round, DesignError> {
    validate_target(&target).map_err(DesignError::BadInput)?;
    let items = prepare_items(items).map_err(DesignError::BadInput)?;
    if let Some(image) = &image {
        validate_image(image).map_err(DesignError::BadInput)?;
    }
    let _one_at_a_time = lock();
    let mut file = load(data_dir, key)?;
    let highest = file.rounds.iter().map(|r| r.n).max().unwrap_or(0);
    let n = file.next_n.max(highest + 1).max(1);
    let round = Round {
        n,
        created_at: now(),
        status: RoundStatus::Open,
        target,
        items,
        note: None,
        resolved_at: None,
        image_png_base64: image,
    };
    file.rounds.push(round.clone());
    let excess = file.rounds.len().saturating_sub(MAX_ROUNDS);
    file.rounds.drain(..excess);
    file.next_n = n + 1;
    save(data_dir, key, &file)?;
    Ok(round)
}

/// All kept rounds, oldest first.
pub fn list_rounds(data_dir: &Path, key: &str) -> Result<Vec<Round>, DesignError> {
    let _one_at_a_time = lock();
    Ok(load(data_dir, key)?.rounds)
}

/// Round `n`, or the newest open round when `n` is `None`.
pub fn get_round(data_dir: &Path, key: &str, n: Option<u32>) -> Result<Round, DesignError> {
    let _one_at_a_time = lock();
    let file = load(data_dir, key)?;
    let found = match n {
        Some(n) => file.rounds.into_iter().find(|r| r.n == n).ok_or_else(|| format!("There is no design round #{n}")),
        None => file
            .rounds
            .into_iter()
            .rev()
            .find(|r| r.status == RoundStatus::Open)
            .ok_or_else(|| "There is no open design round".to_owned()),
    };
    found.map_err(DesignError::NotFound)
}

/// Numbers of the open rounds, oldest first.
pub fn open_numbers(data_dir: &Path, key: &str) -> Result<Vec<u32>, DesignError> {
    let rounds = list_rounds(data_dir, key)?;
    Ok(rounds.iter().filter(|r| r.status == RoundStatus::Open).map(|r| r.n).collect())
}

/// What `resolve_round` did.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Resolved {
    pub n: u32,
    pub status: RoundStatus,
    /// Ids of every item that is done now.
    pub done: Vec<String>,
}

/// Marks items of round `n` done (`items`: only those ids; `None`: all) and stores the agent's
/// `note`. The round becomes `resolved` once every item is done. Calling it again updates the
/// note. An approved round cannot be resolved again.
pub fn resolve_round(
    data_dir: &Path,
    key: &str,
    n: u32,
    note: &str,
    items: Option<&[String]>,
) -> Result<Resolved, DesignError> {
    check_text("`note`", note).map_err(DesignError::BadInput)?;
    let _one_at_a_time = lock();
    let mut file = load(data_dir, key)?;
    let round = find(&mut file, n)?;
    if round.status == RoundStatus::Approved {
        return Err(DesignError::BadInput(format!("Round #{n} is already approved")));
    }
    if let Some(ids) = items {
        if let Some(unknown) = ids.iter().find(|id| !round.items.iter().any(|i| &i.id == *id)) {
            return Err(DesignError::BadInput(format!("Round #{n} has no item `{unknown}`")));
        }
    }
    for item in &mut round.items {
        if items.map_or(true, |ids| ids.contains(&item.id)) {
            item.status = ItemStatus::Done;
        }
    }
    round.note = Some(note.to_owned());
    if round.items.iter().all(|i| i.status == ItemStatus::Done) {
        round.status = RoundStatus::Resolved;
        round.resolved_at.get_or_insert_with(now);
    }
    let done = round.items.iter().filter(|i| i.status == ItemStatus::Done).map(|i| i.id.clone()).collect();
    let out = Resolved { n, status: round.status, done };
    save(data_dir, key, &file)?;
    Ok(out)
}

/// The user's approval of round `n` (an approved round stays approved).
pub fn approve_round(data_dir: &Path, key: &str, n: u32) -> Result<Round, DesignError> {
    let _one_at_a_time = lock();
    let mut file = load(data_dir, key)?;
    let round = find(&mut file, n)?;
    round.status = RoundStatus::Approved;
    let approved = round.clone();
    save(data_dir, key, &file)?;
    Ok(approved)
}
