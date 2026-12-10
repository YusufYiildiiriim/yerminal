export type CommitInfo = { id: string; shortId: string; message: string; author: string; timestamp: number; parents: string[]; branches: string[] };
export type CommitFileChange = { path: string; kind: string; additions?: number; deletions?: number };
export type BranchInfo = { name: string; isRemote: boolean; isHead: boolean; ahead: number | null; behind: number | null; upstream?: string | null };
