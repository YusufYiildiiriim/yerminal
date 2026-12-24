const IMAGE_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  ico: "image/x-icon",
};

export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 16;
const ZOOM_STEP = 1.25;

/** MIME type for a previewable image path, or null. The extension check ignores case. */
export function imageMimeType(path: string): string | null {
  const extension = /\.([^./\\]+)$/.exec(path)?.[1].toLowerCase();
  return extension && Object.hasOwn(IMAGE_TYPES, extension) ? IMAGE_TYPES[extension] : null;
}

export function isImagePath(path: string): boolean {
  return imageMimeType(path) !== null;
}

/** Scale that shows the whole image in the viewport. Small images are not enlarged. */
export function fitScale(width: number, height: number, viewportWidth: number, viewportHeight: number): number {
  if (width <= 0 || height <= 0 || viewportWidth <= 0 || viewportHeight <= 0) return 1;
  return Math.min(1, viewportWidth / width, viewportHeight / height);
}

/** One zoom step from the current scale. A fitted scale below the minimum never jumps upwards on zoom out. */
export function stepZoom(scale: number, direction: "in" | "out"): number {
  const next = direction === "in" ? scale * ZOOM_STEP : scale / ZOOM_STEP;
  return Math.min(MAX_ZOOM, Math.max(Math.min(MIN_ZOOM, scale), next));
}
