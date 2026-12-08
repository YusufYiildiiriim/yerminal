mod branches;
mod commit;
mod commit_files;
mod conflicts;
mod diff;
mod history;
mod merge;
mod paths;
mod repository;
mod stage;
mod status;
mod types;
mod versions;

#[cfg(test)]
mod test_support;

pub use branches::{branches, checkout_branch, checkout_commit, create_branch, delete_branch, rename_branch};
pub use commit::commit_staged;
pub use commit_files::{commit_file_content, commit_file_diff, commit_files};
pub use conflicts::resolve_conflict;
pub use diff::diff;
pub use history::{all_history, branch_history, history, outgoing_commits, pushed_history};
pub use merge::{merge_abort, merge_branch, merge_message};
pub use repository::repository_info;
pub use stage::{discard_worktree_file, discard_worktree_files, stage_file, stage_paths, unstage_file, unstage_paths};
pub use status::status;
pub use types::{BranchInfo, CommitFileChange, CommitFileContent, CommitInfo, DiffVersions, FileChange, HistoryPage, MergeOutcome, RepositoryInfo};
pub use versions::{commit_file_versions, diff_versions};
pub(crate) use repository::open_repository;
