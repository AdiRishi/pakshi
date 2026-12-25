import { useSyncExternalStore } from "react";

const minute = 60_000;

function subscribe(changed: () => void) {
  const timer = setInterval(changed, minute / 4);
  return () => clearInterval(timer);
}

/** The time, to the minute. What shows it stays right on a page that is open all day. */
export const useNow = () =>
  useSyncExternalStore(subscribe, () => Math.floor(Date.now() / minute) * minute);
