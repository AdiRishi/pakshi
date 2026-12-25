import { useSyncExternalStore } from "react";

/** The files on their way, on any page of Studio. */
let count = 0;
const listeners = new Set<() => void>();

function add(by: 1 | -1) {
  count += by;
  for (const listener of listeners) listener();
}

/** Counts an upload, until somebody calls what it gives back. */
export function countUpload() {
  add(1);
  return () => add(-1);
}

export const isUploading = () => count > 0;

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const useIsUploading = () => useSyncExternalStore(subscribe, isUploading);
