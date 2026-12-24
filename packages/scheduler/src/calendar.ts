import * as Cron from "effect/Cron";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

export const TimeZone = Schema.String.check(
  Schema.makeFilter(
    (value) =>
      Option.exists(DateTime.zoneFromString(value), DateTime.isTimeZoneNamed) ||
      "Use a named IANA time zone.",
  ),
);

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
  timeZone: TimeZone,
});
export type Schedule = typeof Schedule.Type;

function localTime(at: number, timeZone: string) {
  return DateTime.toDate(DateTime.makeZonedUnsafe(at, { timeZone }));
}

/** The next matching local time. A missing minute never runs and a repeated one runs once. */
export function nextRun({ cron, timeZone }: Omit<Schedule, "name">, after: number) {
  // Enumerate wall times first. Resolving a missing time directly can move it
  // past a valid match on the same day, especially across a half-hour gap.
  const expression = Cron.parseUnsafe(cron, "UTC");
  const zone = DateTime.zoneMakeNamedUnsafe(timeZone);
  let wall = localTime(after, timeZone);
  for (let skipped = 0; skipped <= 24 * 60; skipped++) {
    wall = Cron.next(expression, wall);
    const run = DateTime.makeZonedUnsafe(wall, {
      timeZone: zone,
      adjustForTimeZone: true,
      disambiguation: "earlier",
    });
    if (run.epochMilliseconds > after && DateTime.toDate(run).getTime() === wall.getTime()) {
      return run.epochMilliseconds;
    }
  }
  throw new RangeError("No matching local time after a full day of skipped minutes.");
}
