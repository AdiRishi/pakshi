import type { FieldDefinition, FieldKind } from "../fields/fields.ts";
import type { CollectionDefinition, RecordsView } from "./site.ts";

export const viewKind = (view: RecordsView) =>
  view === "table" || "table" in view ? "table" : "board" in view ? "board" : "calendar";

export function tableColumns(views: readonly RecordsView[]) {
  const view = views.find((one) => one !== "table" && "table" in one);
  return view?.table;
}

const kinds = [
  "text",
  "slug",
  "number",
  "boolean",
  "select",
  "date",
  "time",
  "datetime",
  "reference",
  "account",
  "money",
  "amount",
  "price",
  "address",
  "link",
  "file",
] as const satisfies readonly FieldKind[];

export type TableFieldKind = (typeof kinds)[number];

export const isForRecordings = (field: FieldDefinition) =>
  field.kind === "file" && field.types?.some((type) => /^(?:audio|video)\//u.test(type)) === true;

/** A content list reads draft summaries. Forms and records have the full values. */
export function isTableField(made: CollectionDefinition["made"], field: FieldDefinition) {
  if ("staff" in field && field.staff === "hidden") return false;
  if (!kinds.some((kind) => kind === field.kind)) return false;
  if (made !== "content") return true;
  if (field.kind === "file") return isForRecordings(field);
  return field.kind !== "link" && !(field.kind === "text" && field.multiline);
}
