import type { FieldDefinition } from "../fields/fields.ts";
import type { CollectionDefinition } from "../site/site.ts";
import { isTableField, viewKind } from "../site/views.ts";

export function checkViews(name: string, { made, staff, views, fields }: CollectionDefinition) {
  if (!views) return [];
  if (made === "single" || staff === "hidden")
    return [`${name} has no list in Studio. Remove views.`];
  if (!views.length) return [`The views of ${name} are empty. Omit views to use a table.`];

  const fault = (shape: string, field: string, fits: (one: FieldDefinition) => boolean) => {
    const named = fields[field];
    if (!named || !Object.hasOwn(fields, field))
      return [`The ${shape} of ${name} names ${field}, and there is no such field.`];
    if ("staff" in named && named.staff === "hidden")
      return [
        `The ${shape} of ${name} names ${field}, which staff can't see. Name a field that they see.`,
      ];
    if (fits(named)) return [];
    if (shape === "table")
      return [`The table of ${name} can't show ${field}. Choose a field that fits in a list.`];
    return [
      shape === "board"
        ? `The board of ${name} needs a field.select() with one answer, and ${field} is something else.`
        : `The calendar of ${name} needs a field.date() or a field.datetime(), and ${field} is something else.`,
    ];
  };
  const shapes = views.map(viewKind);
  const twice = shapes.find((shape, at) => shapes.indexOf(shape) !== at);
  return [
    ...(twice === undefined
      ? []
      : [`${name} has its ${twice} twice in views, and Studio shows one of each. Remove one.`]),
    ...views.flatMap((view) => {
      if (view === "table") return [];
      if (Object.keys(view).length !== 1) return [`Name each view of ${name} separately in views.`];
      if ("table" in view) {
        if (!view.table.length) return [`The table of ${name} is empty. Name at least one field.`];
        return view.table.flatMap((field, at) =>
          view.table.indexOf(field) !== at
            ? [`The table of ${name} names ${field} twice. Remove one.`]
            : fault("table", field, (one) => isTableField(made, one)),
        );
      }
      if (made !== "records")
        return [`Only records can have a ${viewKind(view)}. Use a table for ${name}.`];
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
