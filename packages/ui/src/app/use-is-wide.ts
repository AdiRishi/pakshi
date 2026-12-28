import { useSyncExternalStore } from "react";

/** A hook that follows the size of the window. */
export function windowHook(query: string) {
  const media = () => matchMedia(query);
  const onChange = (listener: () => void) => {
    const now = media();
    now.addEventListener("change", listener);
    return () => now.removeEventListener("change", listener);
  };
  return () =>
    useSyncExternalStore(
      onChange,
      () => media().matches,
      () => true,
    );
}

/** Whether there is room for the menu beside the page. */
export const useIsWide = windowHook("(width >= 48rem)");
