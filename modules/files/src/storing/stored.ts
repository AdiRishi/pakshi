import * as Schema from "effect/Schema";

/** What there is to know of the bytes behind an ID. A former file has the same columns. */
export const contents = {
  object: Schema.String,
  public_id: Schema.String,
  name: Schema.String,
  type: Schema.String,
  bytes: Schema.Int,
  width: Schema.Int,
  height: Schema.Int,
  focus_x: Schema.Finite,
  focus_y: Schema.Finite,
  /** What it shows, by language. */
  alt: Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)),
  uploaded_at: Schema.Int,
};
export const Stored = Schema.Struct({ id: Schema.String, ...contents });

export const columnsOf = (table: string) =>
  Object.keys(contents)
    .map((column) => `${table}.${column}`)
    .join(", ");
