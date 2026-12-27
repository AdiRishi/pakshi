import { useSyncExternalStore } from "react";

const wide = () => matchMedia("(width >= 48rem)");
const onWidth = (listener: () => void) => {
  const query = wide();
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
};

/** Whether there is room for the menu beside the page. */
export const useIsWide = () =>
  useSyncExternalStore(
    onWidth,
    () => wide().matches,
    () => true,
  );
