import type {
  Collection,
  DataConfig,
  Field,
  FieldType,
  PrivateRecord,
  RecordPage,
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

type FieldValues<F extends Collection["fields"]> = {
  readonly [K in keyof F as F[K] extends { optional: true } ? never : K]: Value<F[K]>;
} & {
  readonly [K in keyof F as F[K] extends { optional: true } ? K : never]?: Value<F[K]>;
};

type Managed<C extends Collection> = NonNullable<C["managed"]>;

type Item<C extends Collection> = Omit<PrivateRecord, "values"> & {
  readonly values: FieldValues<C["fields"]> & Partial<FieldValues<Managed<C>>>;
};

type Created<C extends Collection> =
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

type CollectionClient<C extends Collection> = {
  create(
    input: CreateInput<FieldValues<C["fields"]> & Partial<Record<keyof Managed<C>, never>>>,
  ): Promise<Created<C>>;
  list(cursor?: string): Promise<Page<C> | null>;
};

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
    client(binding: RecordsApi, { cookie }: ClientOptions = {}) {
      function collection(name: string) {
        return {
          create({ key, values, retryOnly }: CreateInput<Values>) {
            return binding.recordCreate(name, key, values, cookie, retryOnly);
          },
          list(cursor?: string) {
            return binding.recordList(name, cursor, cookie);
          },
        };
      }
      return Object.fromEntries(
        Object.keys(options.collections).map((name) => [name, collection(name)] as const),
      );
    },
  };
}
