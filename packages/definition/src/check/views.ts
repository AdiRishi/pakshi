import type { FieldDefinition } from "../fields/fields.ts";
import type { CollectionDefinition } from "../site/site.ts";

const isHidden = (field: FieldDefinition) => "staff" in field && field.staff === "hidden";

/** Studio draws a board out of the options of a field, and a calendar out of its dates or times. */
export function checkViews(name: string, { views = [], fields }: CollectionDefinition) {
  const fault = (shape: string, field: string, fits: (one: FieldDefinition) => boolean) => {
    const named = fields[field];
    if (!named) return [`The ${shape} of ${name} names ${field}, and there is no such field.`];
    if (isHidden(named))
      return [
        `The ${shape} of ${name} names ${field}, which staff can't see. Name a field that they see.`,
      ];
    return fits(named)
      ? []
      : [
          shape === "board"
            ? `The board of ${name} needs a field.select() with one answer, and ${field} is something else.`
            : `The calendar of ${name} needs a field.date() or a field.datetime(), and ${field} is something else.`,
        ];
  };
  const shapes = views.map((view) =>
    view === "table" ? view : "board" in view ? "board" : "calendar",
  );
  const twice = shapes.find((shape, at) => shapes.indexOf(shape) !== at);
  return [
    ...(twice === undefined
      ? []
      : [`${name} has its ${twice} twice in views, and Studio shows one of each. Remove one.`]),
    ...views.flatMap((view) => {
      if (view === "table") return [];
      if ("board" in view)
        return fault("board", view.board, (field) => field.kind === "select" && !field.many);
      const times = [view.calendar].flat();
      const faults = times.flatMap((field) =>
        fault("calendar", field, ({ kind }) => kind === "date" || kind === "datetime"),
      );
      const [start, end = start] = times.map((field) => fields[field]?.kind);
      return faults.length || start === end
        ? faults
        : [
            `The calendar of ${name} begins with a ${start} and ends with a ${end}. Take two fields of the same kind.`,
          ];
    }),
  ];
}
