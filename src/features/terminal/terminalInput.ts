/** Largest chunk sent in one write_terminal call; the backend rejects bigger chunks. */
export const MAX_TERMINAL_INPUT_CHUNK_BYTES = 64 * 1024;

/** UTF-8 length of one code point (a lone surrogate is encoded as U+FFFD, 3 bytes). */
function utf8Length(character: string): number {
  const code = character.codePointAt(0) ?? 0;
  if (character.length === 1 && code >= 0xd800 && code <= 0xdfff) return 3;
  if (code < 0x80) return 1;
  if (code < 0x800) return 2;
  if (code < 0x10000) return 3;
  return 4;
}

/**
 * Splits terminal input into chunks of at most 64 KiB of UTF-8 bytes. Splits
 * fall between code points, so a multi-byte character or surrogate pair is
 * never cut. Concatenating the chunks gives back the input.
 */
export function splitTerminalInput(data: string): string[] {
  const chunks: string[] = [];
  let chunk = "";
  let chunkBytes = 0;
  // for...of walks code points, so surrogate pairs stay together.
  for (const character of data) {
    const bytes = utf8Length(character);
    if (chunk !== "" && chunkBytes + bytes > MAX_TERMINAL_INPUT_CHUNK_BYTES) {
      chunks.push(chunk);
      chunk = "";
      chunkBytes = 0;
    }
    chunk += character;
    chunkBytes += bytes;
  }
  if (chunk !== "") chunks.push(chunk);
  return chunks;
}

/**
 * Returns a function that queues terminal input for sending. Chunks of every
 * input go out one at a time, in order, across separate inputs. After a chunk
 * fails, `onError` is called once and the rest of that input is dropped; later
 * inputs still send. The returned promise settles when that input is done.
 */
export function createTerminalInputQueue(
  send: (chunk: string) => Promise<void>,
  onError: (error: unknown) => void,
): (data: string) => Promise<void> {
  let tail: Promise<void> = Promise.resolve();
  return (data) => {
    const chunks = splitTerminalInput(data);
    tail = tail
      .then(async () => {
        for (const chunk of chunks) {
          try {
            await send(chunk);
          } catch (error) {
            onError(error);
            return;
          }
        }
      })
      // A throwing onError must not stop later input from being sent.
      .catch(() => {});
    return tail;
  };
}
