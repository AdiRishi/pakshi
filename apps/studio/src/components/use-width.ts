import { useSyncExternalStore } from "react";

/** Whether the window has at least this width. Zooming in makes it narrower too. */
function widthHook(query: string) {
  const media = window.matchMedia(query);
  const subscribe = (changed: () => void) => {
    media.addEventListener("change", changed);
    return () => media.removeEventListener("change", changed);
  };
  return () => useSyncExternalStore(subscribe, () => media.matches);
}

/** Room for a table. */
export const useTableRoom = widthHook("(min-width: 44rem)");
/** Room for the page of the site beside the editor and the menu. */
export const usePreviewRoom = widthHook("(min-width: 80rem)");
