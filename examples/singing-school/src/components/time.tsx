import { Time as TimeOnPage } from "pakshi/react";
import { useSyncExternalStore } from "react";

import { CHENNAI, zoneName } from "../when";

const never = () => () => {};

/** The visitor's time zone. The server doesn't know it, so the page starts with Chennai's and says so. */
export const useTimeZone = () =>
  useSyncExternalStore(
    never,
    () => Intl.DateTimeFormat().resolvedOptions().timeZone,
    () => CHENNAI,
  );

export const Day = ({ at }: { at: Date }) => (
  <TimeOnPage
    value={at}
    zone="visitor"
    options={{ weekday: "long", day: "numeric", month: "long" }}
  />
);

export const Time = ({ at }: { at: Date }) => <TimeOnPage value={at} zone="visitor" show="time" />;

export function WhoseTime({ at }: { at: Date }) {
  const zone = zoneName(useTimeZone(), at);
  return zone === zoneName(CHENNAI, at) ? <>{zone}</> : <>{zone}, where you are</>;
}
