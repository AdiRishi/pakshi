import { useSyncExternalStore } from "react";

/** Leaves room for a table beside the sidebar. Zooming in narrows the window too. */
const wide = window.matchMedia("(min-width: 72rem)");

function subscribe(changed: () => void) {
  wide.addEventListener("change", changed);
  return () => wide.removeEventListener("change", changed);
}

export function useWide() {
  return useSyncExternalStore(subscribe, () => wide.matches);
}
