import { useSyncExternalStore } from "react";

const subscribe = (listener: () => void) => {
  addEventListener("hashchange", listener);
  return () => removeEventListener("hashchange", listener);
};

/** The part of the address that says which page is open, such as "/orders/1240". */
export const usePath = () =>
  useSyncExternalStore(subscribe, () => location.hash.slice(1) || "/home");

export const go = (path: string) => {
  location.hash = path;
};
