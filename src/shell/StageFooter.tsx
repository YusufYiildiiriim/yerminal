import type { RepositoryInfo } from "../features/git/repositoryEntries";

// Origin status from the real commit ids: in sync when the upstream is at HEAD, differs when it is not, no origin when nothing tracks.
function originStatus(repo: RepositoryInfo): string {
  if (!repo.upstreamOid) return "no origin";
  return repo.upstreamOid === repo.headOid ? "origin in sync" : "origin differs";
}

// Footer strip under the stage cards: "branch · state · origin status" on the left, a short view summary on the right.
// The repository comes from the shared read in App, so the footer never reads it a second time.
export function StageFooter({ repo, info }: { repo: RepositoryInfo | null | undefined; info: string }) {
  return <footer className="stage-footer" aria-label="Stage status">
    <span className="stage-footer-repo">
      <span className="stage-footer-dot" aria-hidden="true" />
      <span>{repo ? `${repo.branch} · ${repo.state} · ${originStatus(repo)}` : "No repository"}</span>
    </span>
    <span className="stage-footer-info">{info}</span>
  </footer>;
}
