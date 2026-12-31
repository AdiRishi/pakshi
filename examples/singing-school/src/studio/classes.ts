import type { Report } from "pakshi/studio";

function meeting(row: Report<"today">["rows"][number]) {
  const { class: id, starts, title, minutes, places, calledOff, present } = row;
  if (
    typeof id !== "string" ||
    typeof starts?.$date !== "string" ||
    typeof title !== "string" ||
    typeof minutes !== "number" ||
    typeof places !== "number" ||
    typeof calledOff !== "boolean" ||
    typeof present !== "boolean"
  )
    throw new Error("The register is incomplete. Reload Studio.");
  return {
    ...row,
    class: id,
    starts: new Date(starts.$date),
    title,
    minutes,
    places,
    calledOff,
    present,
  };
}

/** Bookings keep their time when staff move a class, so one class can meet twice today. */
export const classesIn = ({ rows }: Report<"today">) =>
  [...Map.groupBy(rows.map(meeting), (one) => `${one.class}:${+one.starts}`)]
    .flatMap(([id, [first, ...others]]) => {
      if (!first) return [];
      const { title, starts, minutes, places, calledOff } = first;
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
