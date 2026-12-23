import type {
  Bounds,
  Changes,
  Collection,
  DataConfig,
  Field,
  FieldType,
  PrivateRecord,
  RecordPage,
  RecordQuery,
  RecordsApi,
  Values,
  WriteResult,
} from "@repo/records/types";
import type { ClientOptions } from "@repo/sdk-client";

type ValueByField = {
  text: string;
  integer: number;
  date: string;
  dates: readonly string[];
};

type Value<F extends Field> = F extends FieldType
  ? ValueByField[F]
  : F extends { type: FieldType }
    ? ValueByField[F["type"]]
    : never;

type OptionalFlag<F> = F extends FieldType ? false : F["optional" & keyof F];

type FieldValues<F extends Collection["fields"], Optional extends keyof F> = {
  readonly [K in Exclude<keyof F, Optional>]: Value<F[K]>;
} & {
  readonly [K in Optional]?: Value<F[K]>;
};

type Stored<F extends Collection["fields"]> = FieldValues<
  F,
  { [K in keyof F]: true extends OptionalFlag<F[K]> ? K : never }[keyof F]
>;

type InputFields<F extends Collection["fields"]> = FieldValues<
  F,
  { [K in keyof F]: F[K] extends { optional: true } ? K : never }[keyof F]
>;

type Managed<C extends Collection> = NonNullable<C["managed"]>;

type Item<C extends Collection> = Omit<PrivateRecord, "values"> & {
  readonly values: Stored<C["fields"]> & Partial<Stored<Managed<C>>>;
};

type Write<C extends Collection> =
  | { readonly status: "saved"; readonly record: Item<C> }
  | Exclude<WriteResult, { status: "saved" }>;

type Page<C extends Collection> = Omit<RecordPage, "items"> & {
  readonly items: readonly Item<C>[];
};

type CreateInput<V> = {
  readonly key: string;
  readonly values: V;
  readonly owner?: never;
  readonly retryOnly?: boolean;
};

type Initial<C extends Collection> = InputFields<C["fields"]> &
  Partial<Record<keyof Managed<C>, never>>;

type Editable<F extends Collection["fields"]> = {
  readonly [K in keyof F as F[K] extends { editable: true } ? K : never]:
    | Value<F[K]>
    | (F[K] extends { optional: true } ? null : never);
};

type AtLeastOne<T> = { [K in keyof T]: Pick<T, K> & Partial<T> }[keyof T];

type Patch<C extends Collection, E = Editable<C["fields"]>> = AtLeastOne<E> &
  Partial<Record<Exclude<keyof C["fields"] | keyof Managed<C> | "owner", keyof E>, never>>;

type UpdateInput<V> = {
  readonly ifVersion: string;
  readonly changes: V;
  readonly owner?: never;
};

type Filter<T> =
  | NonNullable<T>
  | (undefined extends T ? null : never)
  | (NonNullable<T> extends string | number ? AtLeastOne<Bounds<NonNullable<T>>> : never);

type Search<V> = Pick<RecordQuery, "cursor" | "limit"> & {
  readonly owner?: never;
  readonly where?: { readonly [K in keyof V]?: Filter<V[K]> };
  readonly orderBy?: AtLeastOne<{
    readonly [K in keyof V as NonNullable<V[K]> extends string | number ? K : never]-?:
      | "asc"
      | "desc";
  }>;
};

type CollectionClient<C extends Collection> = {
  create(input: CreateInput<Initial<C>>): Promise<Write<C>>;
  createIfAbsent(key: string, values: Initial<C>): Promise<Write<C>>;
  get(id: string): Promise<Item<C> | null>;
  update(id: string, input: UpdateInput<Patch<C>>): Promise<Write<C>>;
  list(
    query?: Search<InputFields<C["fields"]> & Partial<Stored<Managed<C>>>> | string,
  ): Promise<Page<C> | null>;
};

function hasFilters(query: RecordQuery | string): query is Required<Pick<RecordQuery, "where">> {
  return Object.prototype.hasOwnProperty.call(query, "where");
}

function checkFilters(where: RecordQuery["where"]) {
  if (where === undefined) throw new Error("Record filters cannot be undefined.");
  for (const [field, value] of Object.entries(where)) {
    if (
      value === undefined ||
      (value !== null && Object.values(value).some((bound) => bound === undefined))
    )
      throw new Error(`Record filter "${field}" cannot be undefined.`);
  }
}

type Options = Omit<DataConfig, "id">;
export function data<const O extends Options>(
  options: O,
): O & {
  readonly id: "data";
  client(
    binding: RecordsApi,
    options?: ClientOptions,
  ): {
    readonly [Name in keyof O["collections"]]: CollectionClient<O["collections"][Name]>;
  };
};
export function data(options: Options) {
  return {
    ...options,
    id: "data" as const,
    client(binding: RecordsApi, { cookie, createIfAbsent }: ClientOptions = {}) {
      function collection(name: string) {
        return {
          create({ key, values, retryOnly }: CreateInput<Values>) {
            return binding.recordCreate(name, key, values, cookie, retryOnly);
          },
          createIfAbsent(key: string, values: Values) {
            if (createIfAbsent) return createIfAbsent(name, key, values);
            return binding.recordCreateIfAbsent(name, key, values, cookie);
          },
          get(id: string) {
            return binding.recordGet(name, id, cookie);
          },
          update(id: string, { ifVersion, changes }: UpdateInput<Changes>) {
            return binding.recordUpdate(name, id, ifVersion, changes, cookie);
          },
          async list(query?: RecordQuery | string) {
            if (query !== undefined && hasFilters(query)) checkFilters(query.where);
            return binding.recordList(name, query, cookie);
          },
        };
      }
      return Object.fromEntries(
        Object.keys(options.collections).map((name) => [name, collection(name)] as const),
      );
    },
  };
}
