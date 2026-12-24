import type { ContentConfig, Entry, Field, Fields, Page, Query } from "@repo/content-contract/site";
import type { AtLeastOne, DataOf, Keys, References, ValueOf } from "@repo/fields/site";

export type Options = Omit<ContentConfig, "id">;
type Name<C extends Options> = keyof C["collections"] & string;
type Ref = Extract<Field, { type: "reference" }>;
type FieldsOf<C extends Options, N extends Name<C>> = C["collections"][N]["fields"];

/** A referenced entry can be unpublished, so its ID can be missing from public reads. */
type Data<F extends Fields, Draft extends boolean> = DataOf<F, Draft> & {
  readonly [
    K in References<F> as F[K] extends { many: true } ? `${K}Ids` : `${K}Id`
  ]: F[K] extends { many: true } ? readonly string[] : string | null;
};

type Linked<C extends Options, F extends Field> = F extends Ref
  ? ContentEntry<C, F["collection"] & Name<C>>
  : never;

type Expanded<C extends Options, F extends Fields, Include extends string> = {
  readonly [K in Include]: F[K] extends { many: true }
    ? readonly Linked<C, F[K]>[]
    : Linked<C, F[K]> | null;
};

export type ContentEntry<
  C extends Options,
  N extends Name<C>,
  Include extends string = never,
  Draft extends boolean = false,
> = Pick<Entry, "id" | "revision"> & {
  readonly collection: N;
  readonly locale: C["locales"][number];
  readonly data: Data<FieldsOf<C, N>, Draft> & Expanded<C, FieldsOf<C, N>, Include>;
};

type Ordered = "text" | "number" | "integer" | "money" | "date" | "datetime";
type Sortable = Ordered | "boolean" | "select" | "media";

type Filter<F extends Field> =
  | (F extends Ref ? string : ValueOf<F>)
  | (F["type"] extends Ordered ? AtLeastOne<Record<"gte" | "lte", ValueOf<F>>> : never);

type Lookup<C extends Options, Include extends string> = Pick<Query, "fallback"> & {
  readonly locale?: C["locales"][number];
  readonly include?: [Include] extends [never] ? never : Readonly<Record<Include, true>>;
};

type Search<C extends Options, F extends Fields, Include extends string> = Lookup<C, Include> &
  Pick<Query, "limit" | "cursor"> & {
    readonly where?: { readonly [K in Keys<F, Sortable | "reference">]?: Filter<F[K]> };
    readonly orderBy?: { readonly [K in Keys<F, Sortable>]?: "asc" | "desc" };
  };

interface Reader<C extends Options, N extends Name<C>, F extends Fields = FieldsOf<C, N>> {
  get<const Include extends References<F> = never>(
    id: string,
    query?: Lookup<C, Include>,
  ): Promise<ContentEntry<C, N, Include> | null>;
  list<const Include extends References<F> = never>(
    query?: Search<C, F, Include>,
  ): Promise<
    Pick<Page, "nextCursor"> & {
      readonly items: readonly ContentEntry<C, N, Include>[];
    }
  >;
}

export type Preview<C extends Options> = {
  [N in Name<C>]: ContentEntry<C, N, never, true> & Pick<Entry, "previewImages">;
}[Name<C>];

export type ContentClient<C extends Options> = {
  readonly [N in Name<C>]: Reader<C, N>;
} & {
  preview(token: string, options?: { fallback?: boolean }): Promise<Preview<C> | null>;
};
