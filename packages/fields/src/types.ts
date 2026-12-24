/** Text for staff, or the same text in several languages. Studio falls back to `en`. */
export type Label = string | { readonly en: string; readonly [language: string]: string };

// Type aliases stay assignable to JSON, which interfaces are not.
export type FieldOptions = {
  /** Permanent storage key. Defaults to the field name. */
  readonly key?: string;
  readonly label?: Label;
  readonly required?: boolean;
  readonly unique?: boolean;
  /** Published collections only. Each language keeps its own value. */
  readonly localized?: boolean;
  /** Staff can read the field, but only site code can change it. */
  readonly readOnly?: boolean;
  /** Only site code uses the field. Studio and the staff API leave it out. Not for published collections. */
  readonly internal?: boolean;
};

type Default<Value> = {
  /** Used when a new record leaves the field out. A `datetime` is ISO 8601 text here. */
  readonly default?: Value;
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
    | ({ readonly type: "text"; readonly multiline?: boolean } & Default<string>)
    | ({ readonly type: "integer" } & Default<number>)
    | ({ readonly type: "number" } & Default<number>)
    | ({ readonly type: "boolean" } & Default<boolean>)
    | ({ readonly type: "date" } & Default<string>)
    | ({ readonly type: "datetime" } & Default<string>)
    | ({
        readonly type: "select";
        readonly options: readonly [string, ...string[]];
      } & Default<string>)
    /** A whole number of the currency's smallest unit, such as pence. */
    | ({ readonly type: "money"; readonly currency: string } & Default<number>)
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
