// Type aliases stay assignable to JSON, which interfaces are not.
export type FieldOptions = {
  /** Permanent storage key for a top-level field. Defaults to the field name. */
  readonly key?: string;
  readonly label?: string;
  readonly required?: boolean;
  readonly unique?: boolean;
  /** Published collections only. Each language keeps its own value. */
  readonly localized?: boolean;
  /** Staff can read the field, but only site code can change it. */
  readonly readOnly?: boolean;
};

export type ListItem =
  | { readonly type: "text" }
  | { readonly type: "integer" }
  | { readonly type: "number" }
  | { readonly type: "date" }
  | { readonly type: "datetime" }
  | { readonly type: "select"; readonly options: readonly [string, ...string[]] };

export type Field = FieldOptions &
  (
    | { readonly type: "text"; readonly multiline?: boolean }
    | { readonly type: "integer" }
    | { readonly type: "number" }
    | { readonly type: "boolean" }
    | { readonly type: "date" }
    | { readonly type: "datetime" }
    | { readonly type: "select"; readonly options: readonly [string, ...string[]] }
    /** A whole number of the currency's smallest unit, such as pence. */
    | { readonly type: "money"; readonly currency: string }
    | { readonly type: "reference"; readonly collection: string; readonly many?: boolean }
    | { readonly type: "list"; readonly of: ListItem }
    | { readonly type: "group"; readonly fields: Fields }
    | { readonly type: "blocks"; readonly blocks: Readonly<Record<string, Fields>> }
    | { readonly type: "media" }
    | { readonly type: "richText" }
  );

export type Fields = { readonly [name: string]: Field };

export type Value = string | number | boolean | null | readonly Value[] | Values;
export interface Values {
  readonly [name: string]: Value;
}

export type Problem = "required" | "invalid" | "unique" | "reference";
export type Problems = Readonly<Record<string, string>>;
