import type { Fields, Problems, Value, Values } from "@repo/fields/site";

// Type aliases stay assignable to JSON, which interfaces are not.
export type ActionDefinition = {
  readonly label: string;
  /** `false` for an action on the collection, such as one that creates a record. */
  readonly record?: boolean;
  /** What staff fill in before the action runs. */
  readonly input?: Fields;
};

export type UniqueRule =
  | readonly string[]
  /** Only covers records that match every condition. A select says yes or no for each option. */
  | {
      readonly fields: readonly string[];
      readonly when: Readonly<Record<string, Scalar | Readonly<Record<string, boolean>>>>;
    };

export type DataCollection = {
  readonly label?: string;
  readonly fields: Fields;
  readonly indexes?: readonly (readonly string[])[];
  /** Each rule allows one record per combination of values. A missing value is exempt. */
  readonly unique?: readonly UniqueRule[];
  readonly actions?: Readonly<Record<string, ActionDefinition>>;
};

export type DataOptions = {
  readonly collections: Readonly<Record<string, DataCollection>>;
  /** Published collections, which records can point at but the Content module stores. */
  readonly published: readonly string[];
};

export type Scalar = string | number | boolean;

export type Comparison = {
  readonly gt?: Scalar;
  readonly gte?: Scalar;
  readonly lt?: Scalar;
  readonly lte?: Scalar;
  readonly in?: readonly Scalar[];
  /** Text to find anywhere in a text field. Ignores case for the letters A to Z. */
  readonly contains?: string;
  /** Finds records without a value. Blank text and an empty list count as empty. */
  readonly empty?: true;
};

/** `null` finds records whose value was never set or was cleared. */
export type Filters = Readonly<Record<string, Scalar | null | Comparison>>;

export type GetInput = {
  readonly collection: string;
  readonly id: string;
  readonly include?: readonly string[];
};

export type CountInput = {
  readonly collection: string;
  readonly where?: Filters;
};

export type ListInput = CountInput & {
  readonly orderBy?: Readonly<Record<string, "asc" | "desc">>;
  readonly include?: readonly string[];
  readonly limit?: number;
  readonly cursor?: string;
};

export type Condition = {
  /** Refuses the change if the record was saved since this version was read. */
  readonly ifVersion?: string;
  /** Refuses the change unless the stored record matches. */
  readonly if?: Filters;
};

type Target = {
  readonly collection: string;
  readonly id: string;
};

export type Operation =
  | (Target & {
      readonly type: "create";
      /** Skips the whole commit if a record with this key exists. */
      readonly key?: string;
      readonly values: Values;
    })
  | (Target &
      Condition & {
        readonly type: "update";
        readonly changes?: Values;
        readonly by?: Readonly<Record<string, number>>;
      })
  | (Target & Condition & { readonly type: "delete" })
  | (Target & Condition & { readonly type: "check" });

/** Datetimes are ISO 8601 text here, and `Date` in the SDK. */
export type StoredRecord = Values & {
  readonly id: string;
  readonly version: string;
  readonly createdAt: string;
  readonly updatedAt: string;
};

export type RecordPage = {
  readonly items: readonly StoredRecord[];
  readonly nextCursor: string | null;
};

export type CommitResult =
  /** The record is `null` after a deletion, and after a batch of several operations. */
  | { readonly status: "saved"; readonly record: StoredRecord | null }
  | { readonly status: "exists"; readonly operation: number; readonly record: StoredRecord }
  | { readonly status: "invalid"; readonly operation: number; readonly errors: Problems }
  | {
      readonly status: "missing" | "conflict" | "unmet";
      readonly operation: number;
    }
  | {
      /** Other records still point at the one to delete. */
      readonly status: "referenced";
      readonly operation: number;
      /** A collection with such a record. Missing if only another release has that collection. */
      readonly by?: string;
    }
  | {
      readonly status: "duplicate";
      readonly collection: string;
      readonly fields: readonly string[];
    };

export type StaffAction = {
  readonly collection: string;
  readonly action: string;
  /** The record and the version staff saw. Left out when the action is on the collection. */
  readonly id?: string;
  readonly version?: string;
  /** The same when a run is repeated after a lost reply, and new for every other run. */
  readonly key: string;
  readonly input: Values;
};

/** What the site's own code may answer. */
export type ActionReply =
  | { readonly status: "done"; readonly message?: string }
  | { readonly status: "refused"; readonly message: string };

export type ActionResult =
  | ActionReply
  | { readonly status: "invalid"; readonly errors: Problems }
  | { readonly status: "missing" | "conflict" };

export type { Value, Values };

export type StaffCollection = {
  readonly name: string;
  readonly label: string;
  readonly fields: Fields;
  readonly actions: readonly {
    readonly name: string;
    readonly label: string;
    /** Whether the action starts from a record. */
    readonly record: boolean;
    readonly input: Fields;
  }[];
};

/** Published entries a record can point at, by ID or by part of the title. */
export type EntriesInput = {
  readonly collection: string;
  readonly ids?: readonly string[];
  readonly search?: string;
};

export type EntryTitle = { readonly id: string; readonly title: string };
