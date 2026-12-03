/** Disclosure chevron: points down when open, right when closed. */
export function ChevronGlyph({ open }: { open: boolean }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d={open ? "M6 9l6 6 6-6" : "M9 6l6 6-6 6"} /></svg>;
}
