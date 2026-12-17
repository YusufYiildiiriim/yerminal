/**
 * A still frame of the hosted window: RGBA rows ready for a canvas. `x` and `y` place it inside
 * the dock content box (device pixels from its top-left corner), where the window's visible part is.
 */
export interface SnapshotImage {
  width: number;
  height: number;
  x: number;
  y: number;
  rgba: Uint8ClampedArray;
}

const HEADER = 16;

function toBytes(raw: unknown): Uint8Array | null {
  if (raw instanceof ArrayBuffer) return new Uint8Array(raw);
  if (ArrayBuffer.isView(raw)) return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  if (Array.isArray(raw)) return Uint8Array.from(raw as number[]);
  return null;
}

/**
 * Reads the native payload: width and height as little-endian u32, the offset inside the dock box
 * as little-endian i32, then RGBA rows. The pixels stay in the received buffer (a view, no copy: a
 * 4K frame is over 30 MB). Anything that is not exactly one whole frame gives null (the caller
 * shows its plain note instead).
 */
export function parseSnapshot(raw: unknown): SnapshotImage | null {
  const bytes = toBytes(raw);
  if (!bytes || bytes.length < HEADER) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(0, true);
  const height = view.getUint32(4, true);
  const x = view.getInt32(8, true);
  const y = view.getInt32(12, true);
  if (width === 0 || height === 0 || bytes.length !== HEADER + width * height * 4) return null;
  const rgba = new Uint8ClampedArray(bytes.buffer, bytes.byteOffset + HEADER, width * height * 4);
  return { width, height, x, y, rgba };
}
