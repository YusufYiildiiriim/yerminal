/** Pending external-change queue: one entry per file, asked in arrival order. */
export function enqueueFiles(queue: readonly string[], files: readonly string[]): string[] {
  const next = [...queue];
  for (const file of files) if (file && !next.includes(file)) next.push(file);
  return next.length === queue.length ? (queue as string[]) : next;
}

export function dequeueFile(queue: readonly string[], file: string): string[] {
  return queue.filter((item) => item !== file);
}
