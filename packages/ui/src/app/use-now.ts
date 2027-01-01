import { minute } from "@repo/definition/time";
import { useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout>;

function refresh() {
  clearTimeout(timer);
  timer = setTimeout(refresh, minute - (Date.now() % minute));
  for (const changed of listeners) changed();
}

function subscribe(changed: () => void) {
  if (!listeners.size) {
    refresh();
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("pageshow", refresh);
  }
  listeners.add(changed);
  return () => {
    listeners.delete(changed);
    if (listeners.size) return;
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", refresh);
    window.removeEventListener("pageshow", refresh);
  };
}

/** All readers see the same minute, including after the page wakes up. */
const currentMinute = () => Math.floor(Date.now() / minute) * minute;
export const useNow = () => useSyncExternalStore(subscribe, currentMinute, currentMinute);
