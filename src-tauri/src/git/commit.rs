use git2::RepositoryState;
use super::repository::open_repository;

pub fn commit_staged(path: &str, message: &str) -> Result<String, String> {
    let message = message.trim();
    if message.is_empty() || message.len() > 64 * 1024 {
        return Err("Enter a commit message of at most 64 KiB".to_owned());
    }
    let mut repo = open_repository(path)?;
    // A merge in progress is concluded by a commit with the merged branch as an extra parent.
    let merging = repo.state() == RepositoryState::Merge;
    let mut merge_heads = Vec::new();
    if merging {
        repo.mergehead_foreach(|oid| {
            merge_heads.push(*oid);
            true
        })
        .map_err(|error| format!("Could not read merge heads: {error}"))?;
    }
    if repo.state() != RepositoryState::Clean && !merging {
        return Err("Finish the current Git operation before committing".to_owned());
    }
    let mut index = repo
        .index()
        .map_err(|error| format!("Could not open Git index: {error}"))?;
    if index.has_conflicts() {
        return Err("Resolve all merge conflicts before committing".to_owned());
    }
    let tree_id = index
        .write_tree()
        .map_err(|error| format!("Could not write staged tree: {error}"))?;
    let tree = repo
        .find_tree(tree_id)
        .map_err(|error| format!("Could not read staged tree: {error}"))?;
    let parent = match repo.head() {
        Ok(head) => Some(
            head.peel_to_commit()
                .map_err(|error| format!("Could not read HEAD commit: {error}"))?,
        ),
        Err(error)
            if error.code() == git2::ErrorCode::UnbornBranch
                || error.code() == git2::ErrorCode::NotFound =>
        {
            None
        }
        Err(error) => return Err(format!("Could not read HEAD: {error}")),
    };
    // Nothing staged: the index equals HEAD's tree or, on an unborn branch, the index is empty.
    // A merge concludes even without staged changes, so it is not checked.
    let nothing_staged = match parent.as_ref() {
        Some(commit) => commit.tree().is_ok_and(|tree| tree.id() == tree_id),
        None => index.is_empty(),
    };
    if !merging && nothing_staged {
        return Err("There are no staged changes to commit".to_owned());
    }
    let signature = repo.signature().map_err(|error| {
        format!("Configure user.name and user.email before committing: {error}")
    })?;
    let mut parents: Vec<_> = parent.iter().cloned().collect();
    for oid in merge_heads {
        parents.push(
            repo.find_commit(oid)
                .map_err(|error| format!("Could not read merged commit: {error}"))?,
        );
    }
    let parents: Vec<&git2::Commit<'_>> = parents.iter().collect();
    let oid = repo
        .commit(
            Some("HEAD"),
            &signature,
            &signature,
            message,
            &tree,
            &parents,
        )
        .map_err(|error| format!("Could not create commit: {error}"))?;
    if merging {
        repo.cleanup_state()
            .map_err(|error| format!("Could not finish the merge: {error}"))?;
    }
    Ok(oid.to_string())
}

#[cfg(test)]
mod tests;
