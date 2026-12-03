import { Fragment } from "react";

/** Root folder path. Breaks after each separator so a long path wraps onto following lines; full path in title. */
export function FolderPath({ path }: { path: string }) {
  const segments = path.split(/(?<=[\\/])/);
  return <small title={path}>{segments.map((segment, index) => (
    <Fragment key={index}>{segment}{index < segments.length - 1 && <wbr />}</Fragment>
  ))}</small>;
}
