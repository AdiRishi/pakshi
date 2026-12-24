import type {
  CommitResult,
  Condition,
  DataCollection,
  Filters,
  Operation,
  RecordPage,
  StoredRecord,
} from "@repo/data-contract/site";
import {
  decodeValues,
  encodeValues,
  type AtLeastOne,
  type DataOf,
  type DecodedValues,
  type Encodable,
  type Fields,
  type Keys,
  type NeededKeys,
  type References,
  type RequiredKeys,
  type ValueOf,
  type Values,
} from "@repo/fields/site";
import type { Json } from "@repo/protocol";
import { largestPage, readAll, type Connection } from "@repo/sdk-client";

export type Collections = Readonly<Record<string, DataCollection>>;

interface System {
  readonly id: string;
  /** Changes on every save. Send it back as `ifVersion`. */
  readonly version: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

type ReferenceIds<F extends Fields> = {
  readonly [K in References<F> as F[K] extends { many: true } ? never : `${K}Id`]: F[K] extends {
    required: true;
  }
    ? string
    : string | null;
} & {
  readonly [
    K in References<F> as F[K] extends { many: true } ? `${K}Ids` : never
  ]: readonly string[];
};

export type RecordOf<F extends Fields> = System & DataOf<F> & ReferenceIds<F>;

/** What each reference expands to. An entry can be withdrawn, so it may be missing. */
type TargetsOf<C extends Collections, Entries, F extends Fields> = {
  readonly [K in References<F>]: F[K] extends { collection: infer Name }
    ? Name extends keyof C
      ? Expansion<F[K], RecordOf<C[Name]["fields"]>, F[K] extends { required: true } ? never : null>
      : Name extends keyof Entries
        ? Expansion<F[K], Entries[Name], null>
        : never
    : never;
};

type Expansion<F, Target, Missing> = F extends { many: true }
  ? readonly Target[]
  : Target | Missing;

type Given<F extends Fields, Needed extends keyof F> = {
  readonly [K in Needed]: ValueOf<F[K]>;
} & {
  readonly [K in Exclude<keyof F, Needed>]?: ValueOf<F[K]> | undefined;
};

/** A field with a default can be left out. */
export type NewValues<F extends Fields> = Given<F, NeededKeys<F>>;
/** What staff sent to an action, after its defaults were filled in. */
export type ActionValues<F extends Fields> = Given<F, RequiredKeys<F>>;

/** `null` clears an optional field. A field set to `undefined` is left alone. */
export type Changes<F extends Fields> = {
  readonly [K in keyof F]?:
    | ValueOf<F[K]>
    | (F[K] extends { required: true } ? never : null)
    | undefined;
};

type Plain<F extends Fields> = Keys<
  F,
  "text" | "integer" | "number" | "boolean" | "date" | "datetime" | "select" | "money"
>;
type Comparable<F extends Fields> = { readonly [K in Plain<F>]: ValueOf<F[K]> } & {
  readonly [K in References<F>]: string;
} & Pick<System, "id" | "createdAt" | "updatedAt">;

type Range<T> = Readonly<Record<"gt" | "gte" | "lt" | "lte", T>> & { readonly in: readonly T[] };
type Filter<T, More = unknown> = T | null | AtLeastOne<Range<T> & More>;
/** Finds records without a value. Blank text and an empty list count as empty. */
type Empty = { readonly empty: true };
/** Finds text anywhere in the field. Ignores case for the letters A to Z. */
type Contains = { readonly contains: string };

export type Where<F extends Fields> = {
  readonly [K in keyof Comparable<F>]?: Filter<
    Comparable<F>[K],
    K extends keyof F ? (K extends Keys<F, "text"> ? Contains & Empty : Empty) : unknown
  >;
} & {
  readonly [K in Exclude<keyof F, keyof Comparable<F>>]?: Empty;
};
export type SortKey<F extends Fields> = Plain<F> | "createdAt" | "updatedAt";

export type Guard<F extends Fields> = {
  /** Refuses the change if someone saved the record after this version was read. */
  readonly ifVersion?: string;
  /** Refuses the change unless the stored record matches. */
  readonly if?: Where<F>;
};

type Refused<Status extends string> = { readonly status: Status };
export type Invalid = {
  readonly status: "invalid";
  /** `required`, `invalid` or `reference`, by field. */
  readonly errors: Readonly<Record<string, string>>;
};
export type Duplicate = {
  readonly status: "duplicate";
  /** The fields of the unique rule that another record already satisfies. */
  readonly fields: readonly string[];
};
type Saved<R> = { readonly status: "saved"; readonly record: R };
type Changed<R> =
  | Saved<R>
  | Invalid
  | Duplicate
  /** `conflict` means a newer version exists. `unmet` means `if` did not match. */
  | Refused<"missing" | "conflict" | "unmet">;

type Increments<F extends Fields> = {
  readonly [K in Keys<F, "integer" | "number" | "money">]?: number;
};

interface Selection<F extends Fields> {
  readonly where?: Where<F>;
  readonly orderBy?: { readonly [K in SortKey<F>]?: "asc" | "desc" };
}

interface Query<F extends Fields> extends Selection<F> {
  /** Up to 100. The default is 25. */
  readonly limit?: number;
  readonly cursor?: string | undefined;
}

interface Page<Item> {
  readonly items: readonly Item[];
  /** Pass this as `cursor` with the same query to read on. */
  readonly nextCursor: string | null;
}

/** Lets an action find the fields of the collection it belongs to. */
export declare const fieldsOf: unique symbol;

/** One collection's records. Helpers can accept this without knowing the rest of the site. */
export interface RecordsClient<F extends Fields> {
  readonly [fieldsOf]?: F;
  get(id: string): Promise<RecordOf<F> | null>;
  list(query?: Query<F>): Promise<Page<RecordOf<F>>>;
  /**
   * Every record that matches, for a `for await` loop. It reads 100 at a time. The loop may change
   * or delete records, but don't sort by a field that it changes.
   */
  all(query?: Selection<F>): AsyncIterable<RecordOf<F>>;
  count(where?: Where<F>): Promise<number>;
  create(values: NewValues<F>): Promise<Saved<RecordOf<F>> | Invalid | Duplicate>;
  /** Saves the record once for this key. A repeat returns the current record unchanged. */
  createIfAbsent(
    key: string,
    values: NewValues<F>,
  ): Promise<(Saved<RecordOf<F>> & { readonly created: boolean }) | Invalid | Duplicate>;
  update(
    id: string,
    change: Guard<F> & { readonly changes: Changes<F> },
  ): Promise<Changed<RecordOf<F>>>;
  /** Adds to stored numbers in one step, so concurrent calls all count. */
  increment(
    id: string,
    change: Guard<F> & { readonly by: Increments<F> },
  ): Promise<Changed<RecordOf<F>>>;
  /** `referenced` means other records still point at this one. */
  delete(
    id: string,
    guard?: Guard<F>,
  ): Promise<Refused<"deleted" | "missing" | "conflict" | "unmet" | "referenced">>;
}

/** TypeScript accepts any object where a collection has nothing to include, so refuse it. */
type Included<Targets, Names extends keyof Targets> = {
  readonly include: [keyof Targets] extends [never] ? never : { readonly [K in Names]: true };
};

/** Adds the references this site can expand. */
export interface CollectionClient<F extends Fields, Targets> extends RecordsClient<F> {
  get<const Include extends keyof Targets>(
    id: string,
    options: Included<Targets, Include>,
  ): Promise<(RecordOf<F> & Pick<Targets, Include>) | null>;
  get(id: string): Promise<RecordOf<F> | null>;
  list<const Include extends keyof Targets>(
    query: Query<F> & Included<Targets, Include>,
  ): Promise<Page<RecordOf<F> & Pick<Targets, Include>>>;
  list(query?: Query<F>): Promise<Page<RecordOf<F>>>;
  all<const Include extends keyof Targets>(
    query: Selection<F> & Included<Targets, Include>,
  ): AsyncIterable<RecordOf<F> & Pick<Targets, Include>>;
  all(query?: Selection<F>): AsyncIterable<RecordOf<F>>;
}

/** The records of a collection, as in `Records<typeof bookings>`. */
export type Records<Definition extends { readonly fields: Fields }> = RecordsClient<
  Definition["fields"]
>;

interface BatchCollection<F extends Fields> {
  /** Returns the new record's ID, which later operations in the batch can point at. */
  create(values: NewValues<F>): string;
  /** Skips the whole batch if a record with this key exists, so a retry is safe. */
  createIfAbsent(key: string, values: NewValues<F>): string;
  update(id: string, change: Guard<F> & { readonly changes: Changes<F> }): void;
  increment(id: string, change: Guard<F> & { readonly by: Increments<F> }): void;
  delete(id: string, guard?: Guard<F>): void;
  /** Requires a record to exist, and to match, without changing it. */
  check(id: string, guard?: Guard<F>): void;
}

type RefusedBatch = {
  /** The record that stopped the batch. Nothing was saved. */
  readonly collection: string;
  readonly id: string;
};
export type BatchResult =
  | { readonly status: "saved" }
  /** An earlier commit created the record with this key. */
  | ({ readonly status: "exists" } & RefusedBatch)
  | (Invalid & RefusedBatch)
  | (Duplicate & Omit<RefusedBatch, "id">)
  | (Refused<"missing" | "conflict" | "unmet" | "referenced"> & RefusedBatch);

export type Batch<C extends Collections> = {
  readonly [Name in keyof C]: BatchCollection<C[Name]["fields"]>;
} & {
  /** Saves every operation, in order, or none of them. */
  commit(): Promise<BatchResult>;
};

export type DataClient<C extends Collections, Entries = {}> = {
  readonly [Name in keyof C]: CollectionClient<
    C[Name]["fields"],
    TargetsOf<C, Entries, C[Name]["fields"]>
  >;
} & {
  /** Collects changes to several records that must be saved together. */
  batch(): Batch<C>;
};

type Loose = Readonly<Record<string, Encodable>>;
interface LooseQuery {
  readonly where?: Loose;
  readonly orderBy?: Readonly<Record<string, "asc" | "desc">>;
  readonly limit?: number;
  readonly cursor?: string | undefined;
  readonly include?: Readonly<Record<string, true>>;
}
interface LooseGuard {
  readonly ifVersion?: string;
  readonly if?: Loose;
}

/** An undefined filter would vanish on the way to the Runtime and match every record. */
function encodeFilters(collection: string, filters: Loose) {
  for (const [name, value] of Object.entries(filters)) {
    const bounds = value instanceof Object && !(value instanceof Date) ? Object.values(value) : [];
    if (value === undefined || bounds.includes(undefined))
      throw new Error(`The filter ${collection}.${name} is undefined. Leave it out to match all.`);
  }
  // SAFETY: Filter types only allow plain values and comparisons, and the Runtime checks them.
  return encodeValues(filters) as Filters;
}

/** Everything a reference can point at. The Data module stores the first kind. */
export type Targets = {
  readonly collections: Collections;
  readonly published: Readonly<Record<string, { readonly fields: Fields }>>;
};

export function decodeRecord(
  targets: Targets,
  collection: string,
  stored: StoredRecord,
): DecodedValues {
  const { collections, published } = targets;
  const fields = collections[collection]?.fields ?? {};
  const record = decodeValues(fields, stored);
  record.createdAt = new Date(stored.createdAt);
  record.updatedAt = new Date(stored.updatedAt);
  for (const [name, field] of Object.entries(fields)) {
    const value = stored[name];
    if (field.type !== "reference" || value == null) continue;
    const { collection: target } = field;
    const entry = published[target];
    const expand = (item: Json) => {
      if (entry) {
        // SAFETY: The Runtime replaced the reference with a published entry.
        const { data, ...rest } = item as Values & { readonly data: Values };
        return { ...rest, data: decodeValues(entry.fields, data) };
      }
      // SAFETY: The Runtime replaced the reference with the stored record.
      return decodeRecord(targets, target, item as StoredRecord);
    };
    record[name] = Array.isArray(value) ? value.map(expand) : expand(value);
  }
  return record;
}

export function dataClient(connection: Connection, targets: Targets) {
  const { collections } = targets;
  function guard(collection: string, checks: LooseGuard = {}): Condition {
    for (const [name, value] of Object.entries(checks))
      if (value === undefined)
        throw new Error(`${name} for ${collection} is undefined. Leave it out to skip the check.`);
    const { ifVersion, if: condition } = checks;
    return {
      ...(ifVersion !== undefined && { ifVersion }),
      ...(condition && { if: encodeFilters(collection, condition) }),
    };
  }
  const operations = {
    create: (collection: string, id: string, values: Loose, key?: string): Operation => ({
      type: "create",
      collection,
      id,
      values: encodeValues(values),
      ...(key !== undefined && { key }),
    }),
    update: (
      collection: string,
      id: string,
      { changes, ...rest }: LooseGuard & { readonly changes: Loose },
    ): Operation => ({
      type: "update",
      collection,
      id,
      changes: encodeValues(changes),
      ...guard(collection, rest),
    }),
    increment: (
      collection: string,
      id: string,
      { by, ...rest }: LooseGuard & { readonly by: Readonly<Record<string, number>> },
    ): Operation => ({ type: "update", collection, id, by, ...guard(collection, rest) }),
    delete: (collection: string, id: string, rest?: LooseGuard): Operation => ({
      type: "delete",
      collection,
      id,
      ...guard(collection, rest),
    }),
    check: (collection: string, id: string, rest?: LooseGuard): Operation => ({
      type: "check",
      collection,
      id,
      ...guard(collection, rest),
    }),
  };

  async function save(operation: Operation) {
    const result = await connection.invoke<CommitResult>("commit", [operation]);
    const { collection } = operation;
    const decode = (record: StoredRecord) => decodeRecord(targets, collection, record);
    switch (result.status) {
      case "saved":
        return result.record
          ? { status: "saved", record: decode(result.record), created: true }
          : { status: "deleted" };
      case "exists":
        return { status: "saved", record: decode(result.record), created: false };
      case "invalid":
        return { status: "invalid", errors: result.errors };
      case "duplicate":
        return { status: "duplicate", fields: result.fields };
      default:
        return { status: result.status };
    }
  }

  function collection(name: string) {
    const include = (selected?: Readonly<Record<string, true>>) =>
      selected && { include: Object.keys(selected) };
    async function list({ where, orderBy, limit, cursor, include: selected }: LooseQuery = {}) {
      const page = await connection.invoke<RecordPage>("list", {
        collection: name,
        ...(where && { where: encodeFilters(name, where) }),
        ...(orderBy && { orderBy }),
        ...(limit !== undefined && { limit }),
        ...(cursor !== undefined && { cursor }),
        ...include(selected),
      });
      return {
        items: page.items.map((record) => decodeRecord(targets, name, record)),
        nextCursor: page.nextCursor,
      };
    }
    return {
      async get(id: string, options?: { include?: Readonly<Record<string, true>> }) {
        const record = await connection.invoke<StoredRecord | null>("get", {
          collection: name,
          id,
          ...include(options?.include),
        });
        return record && decodeRecord(targets, name, record);
      },
      list,
      all: (query?: LooseQuery) =>
        readAll((cursor) => list({ ...query, limit: largestPage, cursor })),
      count: (where?: Loose) =>
        connection.invoke<number>("count", {
          collection: name,
          ...(where && { where: encodeFilters(name, where) }),
        }),
      create: (values: Loose) => save(operations.create(name, crypto.randomUUID(), values)),
      createIfAbsent: (key: string, values: Loose) =>
        save(operations.create(name, crypto.randomUUID(), values, key)),
      update: (id: string, change: Parameters<typeof operations.update>[2]) =>
        save(operations.update(name, id, change)),
      increment: (id: string, change: Parameters<typeof operations.increment>[2]) =>
        save(operations.increment(name, id, change)),
      delete: (id: string, rest?: LooseGuard) => save(operations.delete(name, id, rest)),
    };
  }

  function batch() {
    const pending: Operation[] = [];
    function changes(name: string) {
      const create = (values: Loose, key?: string) => {
        const id = crypto.randomUUID();
        pending.push(operations.create(name, id, values, key));
        return id;
      };
      return {
        create: (values: Loose) => create(values),
        createIfAbsent: (key: string, values: Loose) => create(values, key),
        update(id: string, change: Parameters<typeof operations.update>[2]) {
          pending.push(operations.update(name, id, change));
        },
        increment(id: string, change: Parameters<typeof operations.increment>[2]) {
          pending.push(operations.increment(name, id, change));
        },
        delete(id: string, rest?: LooseGuard) {
          pending.push(operations.delete(name, id, rest));
        },
        check(id: string, rest?: LooseGuard) {
          pending.push(operations.check(name, id, rest));
        },
      };
    }
    return {
      ...Object.fromEntries(Object.keys(collections).map((name) => [name, changes(name)])),
      async commit(): Promise<BatchResult> {
        const result = await connection.invoke<CommitResult>("commit", pending);
        if (result.status === "saved") return { status: "saved" };
        if (result.status === "duplicate") return result;
        const stopped = pending[result.operation];
        const where = { collection: stopped?.collection ?? "", id: stopped?.id ?? "" };
        if (result.status === "invalid")
          return { status: "invalid", errors: result.errors, ...where };
        if (result.status === "exists") return { status: "exists", ...where, id: result.record.id };
        return { status: result.status, ...where };
      },
    };
  }

  return {
    ...Object.fromEntries(Object.keys(collections).map((name) => [name, collection(name)])),
    batch,
  };
}
