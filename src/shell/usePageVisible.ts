import { useEffect, useState } from "react";

function currentlyVisible(): boolean {
  return document.visibilityState !== "hidden";
}

/**
 * True while the page is visible. Pollers depend on it: they stop while it is false and,
 * when it turns true, run one refresh through their effect re-run.
 */
export function usePageVisible(): boolean {
  const [visible, setVisible] = useState(currentlyVisible);

  useEffect(() => {
    const update = () => setVisible(currentlyVisible());
    document.addEventListener("visibilitychange", update);
    update();
    return () => document.removeEventListener("visibilitychange", update);
  }, []);

  return visible;
}
