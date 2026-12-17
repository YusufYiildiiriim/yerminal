import { useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { hostOf } from "./designTypes";

interface PageMeta { title?: string | null; favicon?: string | null }

/** The title and icon of a page: read by the core for a local page, the host and `/favicon.ico` otherwise. */
function useTabMeta(url: string): PageMeta {
  const [meta, setMeta] = useState<PageMeta>({ title: hostOf(url) });
  useEffect(() => {
    let live = true;
    setMeta({ title: hostOf(url) });
    if (isTauri()) {
      void invoke<PageMeta>("design_page_meta", { url })
        .then((next) => { if (live && next) setMeta(next); })
        .catch(() => undefined);
    }
    return () => { live = false; };
  }, [url]);
  return meta;
}

/**
 * A thin browser-like tab strip over a web target: the page icon and title. Marking the icon or the
 * title starts a request that names that part (`tab:favicon`, `tab:title`).
 */
export function DesignTabStrip({ url, onPart }: { url: string; onPart: (part: string) => void }) {
  const { title, favicon } = useTabMeta(url);
  const [iconBroken, setIconBroken] = useState(false);
  useEffect(() => setIconBroken(false), [favicon]);
  return (
    <div className="design-tabstrip" role="group" aria-label="Page tab">
      <div className="design-tab">
        <button type="button" className="design-tab-part" data-part="favicon" aria-label="Mark the tab icon" title="Mark the tab icon" onClick={() => onPart("tab:favicon")}>
          {favicon && !iconBroken ? <img src={favicon} alt="" width={14} height={14} onError={() => setIconBroken(true)} /> : <span className="design-tab-icon-empty" aria-hidden="true" />}
        </button>
        <button type="button" className="design-tab-part design-tab-title" data-part="title" title="Mark the tab title" onClick={() => onPart("tab:title")}>
          {title || hostOf(url)}
        </button>
      </div>
    </div>
  );
}
