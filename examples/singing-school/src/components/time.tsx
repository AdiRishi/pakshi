import { useSyncExternalStore } from "react";

import { CHENNAI, dayIn, timeIn, zoneName } from "../when";

const never = () => () => {};

/** The visitor's time zone. The server doesn't know it, so the page starts with Chennai's and says so. */
export const useTimeZone = () =>
  useSyncExternalStore(
    never,
    () => Intl.DateTimeFormat().resolvedOptions().timeZone,
    () => CHENNAI,
  );

export function Day({ at }: { at: Date }) {
  return <time dateTime={at.toISOString()}>{dayIn(useTimeZone(), at)}</time>;
}

export function Time({ at }: { at: Date }) {
  return <time dateTime={at.toISOString()}>{timeIn(useTimeZone(), at)}</time>;
}

export function WhoseTime({ at }: { at: Date }) {
  const zone = zoneName(useTimeZone(), at);
  return zone === zoneName(CHENNAI, at) ? <>{zone}</> : <>{zone}, where you are</>;
}
