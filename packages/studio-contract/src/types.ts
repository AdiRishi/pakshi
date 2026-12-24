import type {
  Fields,
  Filled,
  Filters,
  JsonOf,
  Label,
  NeededKeys,
  OrderBy,
  Problems,
  Values,
  When,
} from "@repo/fields/site";

export type { Filters, Label };

export type Icon =
  | "calendar"
  | "camera"
  | "chart"
  | "clipboard"
  | "clock"
  | "heart"
  | "images"
  | "inbox"
  | "library"
  | "list"
  | "mail"
  | "map"
  | "money"
  | "package"
  | "people"
  | "store"
  | "ticket"
  | "truck"
  | "wrench";

// Type aliases stay assignable to JSON, which interfaces are not.
type Shown = {
  readonly label: Label;
  readonly icon?: Icon;
  /** Studio's address for it. */
  readonly address: string;
  /** Whether it has a count beside its name. */
  readonly badge: boolean;
};

/** A screen that Studio ships. */
export type ScreenEntry = Shown & { readonly type: "screen" };

export type PageAction = {
  readonly name: string;
  readonly label: Label;
  /** Whether the action starts from a row. */
  readonly record: boolean;
  readonly input: Fields;
  /** What staff read before they agree. Studio names the row itself. */
  readonly confirm?: Label;
  /** The rows that offer the action. All of them if it is missing. */
  readonly when?: When;
};

/** A page that Studio draws from its description, with what this member may do there. */
export type PageEntry = Shown & {
  readonly type: "page";
  readonly module: string;
  readonly name: string;
  readonly fields: Fields;
  /** What the list can filter by: fields, and the row's `id`, `createdAt` and `updatedAt`. */
  readonly filters: readonly string[];
  /** Names of the fields the list can follow. */
  readonly sorts: readonly string[];
  /** One of `sorts` and its direction, which the list follows until staff choose another. */
  readonly orderBy?: Readonly<Record<string, "asc" | "desc">>;
  readonly can: {
    readonly create: boolean;
    readonly update: boolean;
    readonly delete: boolean;
  };
  /** What staff read before they delete a row, besides that it can't be undone. */
  readonly confirmDelete?: Label;
  /** What an empty list says, unless a filter emptied it. */
  readonly empty?: Label;
  readonly actions: readonly PageAction[];
};

export type GroupEntry = {
  readonly type: "group";
  readonly name: string;
  readonly label: Label;
  readonly icon?: Icon;
  readonly entries: readonly (ScreenEntry | PageEntry)[];
};

export type StudioEntry = ScreenEntry | PageEntry | GroupEntry;

/** Counts by address, for the entries with a badge that this member may open. */
export type Badges = Readonly<Record<string, number>>;

/** One row of a list. It holds a value for each field, and the ID of whatever a reference names. */
export type Row = Values & {
  readonly id: string;
  /** Changes with every save, so that staff never overwrite one they have not seen. */
  readonly version?: string;
};

export type PageQuery = {
  readonly where?: Filters;
  readonly orderBy?: OrderBy;
  readonly cursor?: string;
  /** Up to 100. The default is 25. */
  readonly limit?: number;
};

/** Who reads an exported file, which has the headings and the clock that they see in Studio. */
export type ExportView = {
  readonly language: string;
  readonly timeZone: string;
};
export type ExportQuery = Pick<PageQuery, "where" | "orderBy"> & ExportView;

export type RowPage<Listed extends Row = Row> = {
  readonly items: readonly Listed[];
  /** Pass this as `cursor` with the same query to read on. */
  readonly nextCursor: string | null;
};

/** Names what a reference field points at, by ID or by part of the title. */
export type TitlesQuery = {
  readonly collection: string;
  readonly ids?: readonly string[];
  readonly search?: string;
};
export type Title = {
  readonly id: string;
  readonly title: string;
  /** Visitors no longer see it. Rows can still point at it, but staff cannot choose it. */
  readonly withdrawn?: boolean;
};

type Stopped = { readonly status: "missing" | "conflict" };
type Refused = { readonly status: "refused"; readonly message: string };
type Invalid = { readonly status: "invalid"; readonly errors: Problems };

export type CreateInput<Sent = Values> = {
  /** The same when a save is repeated after a lost reply, and new for every other row. */
  readonly key: string;
  readonly values: Sent;
};
export type UpdateInput<Sent = Values> = {
  readonly id: string;
  readonly version?: string;
  readonly changes: Sent;
};
/** `row` is what `list` returns for it from now on, if the module says so. */
export type SaveResult<Saved = { readonly row?: Row }> =
  | ({ readonly status: "saved" } & Saved)
  /** An earlier save with this key added the row. `changed` means someone has edited it since. */
  | ({ readonly status: "exists"; readonly changed: boolean } & Saved)
  /** Another row has the same values in these fields. */
  | { readonly status: "duplicate"; readonly fields: readonly string[] }
  | Invalid
  | Stopped
  | Refused;

export type DeleteInput = { readonly id: string; readonly version?: string };
export type DeleteResult =
  | { readonly status: "deleted" }
  /** Other rows still refer to it. `by` names their page, if this release has it. */
  | { readonly status: "referenced"; readonly by?: Label }
  | Stopped
  | Refused;

export type ActionInput = {
  /** The row and the version staff saw. Left out when the action is on the page. */
  readonly id?: string;
  readonly version?: string;
  /** The same when a run is repeated after a lost reply, and new for every other run. */
  readonly key: string;
  readonly input: Values;
};
export type ActionResult =
  | { readonly status: "done"; readonly message?: string }
  | Invalid
  | Stopped
  | Refused;

/** Something that went wrong and needs a person. */
export type HealthProblem = {
  readonly module: string;
} & (
  | {
      readonly for: "staff";
      readonly message: Label;
      /** Studio's address for the place to fix it. */
      readonly open?: string;
    }
  /** Only the person who runs the site can fix it, so nobody else gets the message. */
  | { readonly for: "operator"; readonly message?: Label }
);

/** The fields of a collection that staff see. */
type Seen<F extends Fields> = {
  readonly [K in keyof F as F[K] extends { internal: true } ? never : K]: F[K];
};
/** The fields that staff can fill in. */
type Writable<F extends Fields> = {
  readonly [K in keyof F as F[K] extends { internal: true } | { readOnly: true } ? never : K]: F[K];
};
type AlwaysThere<F extends Fields> = {
  [K in keyof F]: F[K] extends { required: true } | { type: "reference" } ? K : never;
}[keyof F];

/** One record as staff read it. A `datetime` is ISO 8601 text, and a reference is an ID. */
export type RecordRow<F extends Fields> = {
  readonly id: string;
  readonly version: string;
  readonly createdAt: string;
  readonly updatedAt: string;
} & {
  readonly [K in AlwaysThere<Seen<F>>]: F[K] extends { many: true } | { required: true }
    ? JsonOf<F[K]>
    : JsonOf<F[K]> | null;
} & {
  /** Left out while it is empty. */
  readonly [K in Exclude<keyof Seen<F>, AlwaysThere<Seen<F>>>]?: JsonOf<F[K]>;
};

type Needed<F extends Fields> = Extract<NeededKeys<F>, keyof F>;
/** What staff send for a new record. */
export type RecordValues<F extends Fields> = Pick<Filled<Writable<F>>, Needed<Writable<F>>> &
  Partial<Filled<Writable<F>>>;
/** What staff send to change one. `null` clears a field. */
export type RecordChanges<F extends Fields> = Partial<Filled<Writable<F>>>;
