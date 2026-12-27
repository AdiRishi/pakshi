import type { StudioProps } from "pakshi/studio";
import * as z from "zod/mini";

type Report = NonNullable<ReturnType<StudioProps["useReport"]>["data"]>;

const row = z.object({
  class: z.string(),
  title: z.string(),
  starts: z.pipe(
    z.object({ $date: z.string() }),
    z.transform(({ $date }) => new Date($date)),
  ),
  minutes: z.number(),
  places: z.number(),
  calledOff: z.boolean(),
  booking: z.nullish(z.string()),
  student: z.nullish(z.string()),
  bookedBy: z.nullish(z.string()),
  timeZone: z.nullish(z.string()),
  present: z.boolean(),
  payment: z.nullish(z.enum(["Paid", "Member", "Refunded"])),
  paidMinorUnits: z.nullish(z.number()),
  currency: z.nullish(z.string()),
});

/** The rows of the report `today`, by class. A class without students has one row without a booking. */
export const classesIn = ({ rows }: Report) =>
  [...Map.groupBy(z.array(row).parse(rows), (one) => one.class).values()]
    .flatMap(([first, ...others]) => {
      if (!first) return [];
      const { class: id, title, starts, minutes, places, calledOff } = first;
      const students = [first, ...others].flatMap(({ booking, student, ...rest }) =>
        booking && student ? [{ ...rest, booking, student }] : [],
      );
      return [{ id, title, starts, minutes, places, calledOff, students }];
    })
    .toSorted((one, two) => +one.starts - +two.starts);

export type Class = ReturnType<typeof classesIn>[number];
export type Student = Class["students"][number];

/** The class that is on, or the next one. In the evening it is the last one of the day. */
export function classToOpen<C extends Pick<Class, "starts" | "minutes" | "calledOff">>(
  classes: readonly C[],
  now: number,
) {
  const meeting = classes.filter(({ calledOff }) => !calledOff);
  return (
    meeting.find(({ starts, minutes }) => +starts + minutes * 60_000 > now) ??
    meeting.at(-1) ??
    classes[0]
  );
}
