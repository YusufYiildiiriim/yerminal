import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { fitScale, imageMimeType, stepZoom } from "./imageFiles";
import "./image-preview.css";

type ImagePreviewProps = {
  root: string;
  path: string;
  name: string;
  /** Set for SVG files, whose text stays editable. */
  onOpenSource?: () => void;
};

type Size = { width: number; height: number };

/** Read-only image tab: toolbar, scrollable image and status bar. The object URL lives as long as this view. */
export function ImagePreview({ root, path, name, onOpenSource }: ImagePreviewProps) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [size, setSize] = useState<Size | null>(null);
  const [viewport, setViewport] = useState<Size>({ width: 0, height: 0 });
  const [zoom, setZoom] = useState<number | "fit">("fit");
  const viewportRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    setUrl(null);
    setError(null);
    setSize(null);
    setZoom("fit");
    if (!isTauri()) {
      setError("File preview is available in the desktop app.");
      return;
    }
    invoke<ArrayBuffer>("read_workspace_image_file", { root, path }).then(
      (bytes) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: imageMimeType(path) ?? "" }));
        setUrl(objectUrl);
      },
      (reason) => { if (!cancelled) setError(String(reason)); },
    );
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [root, path]);

  useEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setViewport({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(element);
    return () => observer.disconnect();
  }, [error]);

  const scale = zoom === "fit" ? size ? fitScale(size.width, size.height, viewport.width, viewport.height) : 1 : zoom;
  const zoomBy = (direction: "in" | "out") => setZoom(stepZoom(scale, direction));

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "+" || event.key === "=") zoomBy("in");
    else if (event.key === "-") zoomBy("out");
    else if (event.key === "0") setZoom("fit");
    else if (event.key === "1") setZoom(1);
    else return;
    event.preventDefault();
  };

  return <>
    <div className="code-editor-layout">
      <div className="code-editor-content is-image" onKeyDown={handleKeyDown}>
        <div className="image-preview-toolbar" role="toolbar" aria-label={"Image preview controls for " + name}>
          <button type="button" aria-label="Zoom out" title="Zoom out (-)" disabled={!size} onClick={() => zoomBy("out")}>−</button>
          <span className="image-preview-zoom">{size ? Math.round(scale * 100) + "%" : ""}</span>
          <button type="button" aria-label="Zoom in" title="Zoom in (+)" disabled={!size} onClick={() => zoomBy("in")}>+</button>
          <button type="button" aria-label="Zoom to 100%" title="Actual size (1)" aria-pressed={zoom === 1} disabled={!size} onClick={() => setZoom(1)}>100%</button>
          <button type="button" aria-label="Fit image to panel" title="Fit to panel (0)" aria-pressed={zoom === "fit"} disabled={!size} onClick={() => setZoom("fit")}>Fit</button>
          {onOpenSource && <button type="button" className="image-preview-source" aria-label={"Edit source of " + name} onClick={onOpenSource}>Edit source</button>}
        </div>
        {error ? <div className="code-editor-message code-editor-error" role="alert"><span className="code-editor-message-icon">!</span><strong>Could not open this image</strong><span>{error}</span></div>
          : <div className="image-preview-viewport" ref={viewportRef} tabIndex={0} aria-label={"Image " + name}>
            {url ? <img
              src={url}
              alt={name}
              decoding="async"
              draggable={false}
              // An SVG without an intrinsic size reports zero; it keeps the browser's default size.
              style={size ? { width: size.width * scale, height: size.height * scale } : undefined}
              onLoad={(event) => { const { naturalWidth: width, naturalHeight: height } = event.currentTarget; if (width > 0 && height > 0) setSize({ width, height }); }}
              onError={() => setError("The image is damaged or its format isn't supported.")}
            /> : <span className="image-preview-loading" role="status">Loading image…</span>}
          </div>}
      </div>
    </div>
    <footer className="code-editor-statusbar" aria-live="polite">
      <span>{error ? "Unavailable" : "Read-only preview"}</span>
      {!error && size && <span>{size.width} × {size.height}</span>}
    </footer>
  </>;
}
