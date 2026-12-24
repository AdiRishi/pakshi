import { Schedule, TimeZone } from "@repo/scheduler";
import * as Schema from "effect/Schema";

export { TimeZone };
export type { CallSite } from "./types.ts";

/** The code a release's Site Worker can run for the Runtime. */
export const SiteOptions = Schema.Struct({
  /** Such as `action:bookings.confirm` or `event:checkout.paid`. */
  handlers: Schema.Array(Schema.NonEmptyString).check(
    Schema.makeFilter((handlers) => {
      const repeated = handlers.find((handler, index) => handlers.indexOf(handler) !== index);
      return repeated === undefined || `Declare ${repeated} only once.`;
    }),
  ),
  schedules: Schema.Array(Schedule).check(
    Schema.makeFilter((schedules) => {
      const names = schedules.map(({ name }) => name);
      const repeated = names.find((name, index) => names.indexOf(name) !== index);
      return repeated === undefined || `Declare the schedule ${repeated} only once.`;
    }),
  ),
});
export type SiteOptions = typeof SiteOptions.Type;
