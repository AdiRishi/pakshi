import * as Cron from "effect/Cron";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

export const Schedule = Schema.Struct({
  name: Schema.NonEmptyString.check(Schema.isTrimmed()),
  cron: Schema.String.check(
    Schema.makeFilter((value) => {
      const cron = Cron.parse(value, "UTC");
      if (value.trim().split(/\s+/u).length !== 5 || Result.isFailure(cron))
        return "Use a five-field cron expression.";
      return (
        Result.isSuccess(Result.try(() => Cron.next(cron.success, 0))) ||
        "Choose a cron expression with a matching calendar date."
      );
    }),
  ),
  timezone: Schema.String.check(
    Schema.makeFilter(
      (value) =>
        Option.exists(DateTime.zoneFromString(value), DateTime.isTimeZoneNamed) ||
        "Use a named IANA time zone.",
    ),
  ),
  handler: Schema.NonEmptyString.check(Schema.isTrimmed()),
  version: Schema.Int.check(Schema.isGreaterThan(0)),
});
export type Schedule = typeof Schedule.Type;

export const ScheduleEvent = Schema.Struct({
  name: Schedule.fields.name,
  timezone: Schedule.fields.timezone,
  scheduledAt: Schema.String.check(
    Schema.makeFilter(
      (value) =>
        (value.endsWith("Z") && Option.isSome(DateTime.make(value))) || "Use a UTC timestamp.",
    ),
  ),
  manual: Schema.Boolean,
});
export type ScheduleEvent = typeof ScheduleEvent.Type;

export function localTime(at: number, timezone: string) {
  return DateTime.toDate(DateTime.makeZonedUnsafe(at, { timeZone: timezone }));
}

export function nextRun({ cron, timezone }: Schedule, after: number) {
  // Enumerate wall times first. Resolving a missing time directly can move it
  // past a valid match on the same day, especially across a half-hour gap.
  const expression = Cron.parseUnsafe(cron, "UTC");
  const timeZone = DateTime.zoneMakeNamedUnsafe(timezone);
  let wall = localTime(after, timezone);
  for (let skipped = 0; skipped <= 24 * 60; skipped++) {
    wall = Cron.next(expression, wall);
    const run = DateTime.makeZonedUnsafe(wall, {
      timeZone,
      adjustForTimeZone: true,
      disambiguation: "earlier",
    });
    if (run.epochMilliseconds > after && DateTime.toDate(run).getTime() === wall.getTime()) {
      return run.epochMilliseconds;
    }
  }
  throw new RangeError("No matching local time after a full day of skipped minutes.");
}
