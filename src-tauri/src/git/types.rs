use serde::Serialize;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepositoryInfo {
    pub root: String,
    pub branch: String,
    pub state: String,
    /// The commit HEAD points at, or None when HEAD is unborn.
    pub head_oid: Option<String>,
    /// The commit the checked-out branch's upstream points at, or None without an upstream.
    pub upstream_oid: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileChange {
    pub path: String,
    pub kind: String,
    pub staged: bool,
    pub unstaged: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitInfo {
    pub id: String,
    pub short_id: String,
    pub message: String,
    pub author: String,
    pub timestamp: i64,
    pub parents: Vec<String>,
    pub branches: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitFileChange {
    pub path: String,
    pub kind: String,
    /// Lines added and removed in this commit for the file (0 for binary files).
    pub additions: usize,
    pub deletions: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitFileContent {
    pub content: String,
    pub source_label: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryPage {
    /// Upstream the page was read from ("origin/main"), or None when the branch tracks nothing or HEAD is detached.
    pub upstream: Option<String>,
    pub commits: Vec<CommitInfo>,
}

#[derive(Debug, Serialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BranchInfo {
    pub name: String,
    pub is_remote: bool,
    pub is_head: bool,
    pub ahead: Option<usize>,
    pub behind: Option<usize>,
    pub upstream: Option<String>,
}

#[derive(Debug, Serialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MergeOutcome {
    /// "upToDate", "fastForward", "merged" or "conflicts".
    pub result: String,
    pub conflicts: Vec<String>,
}

/// Full text of both sides of one file's change, for the Monaco diff editor.
/// An absent side (new or deleted file) is an empty string.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffVersions {
    pub original: String,
    pub modified: String,
    pub binary: bool,
    pub too_large: bool,
}
