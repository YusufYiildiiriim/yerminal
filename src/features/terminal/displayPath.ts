/** Removes the Windows verbatim prefix for display: \\?\C:\x -> C:\x, \\?\UNC\server\share -> \\server\share. */
export function displayPath(path: string): string;
export function displayPath(path: string | null | undefined): string | null;
export function displayPath(path: string | null | undefined): string | null {
  if (path == null) return null;
  if (/^\\\\\?\\UNC\\./i.test(path)) return `\\\\${path.slice(8)}`;
  if (/^\\\\\?\\[A-Za-z]:/.test(path)) return path.slice(4);
  return path;
}
