import type {
  ContentOptions,
  SiteDeletion,
  Entry,
  Field,
  Fields,
  Page,
  Query,
} from "@repo/content-contract/site";
import type { AtLeastOne, DataOf, Keys, References, ValueOf } from "@repo/fields/site";

type Options = ContentOptions;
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

type Selection<C extends Options, F extends Fields, Include extends string> = Lookup<C, Include> & {
  readonly where?: { readonly [K in Keys<F, Sortable | "reference">]?: Filter<F[K]> };
  readonly orderBy?: { readonly [K in Keys<F, Sortable>]?: "asc" | "desc" };
};

type Search<C extends Options, F extends Fields, Include extends string> = Selection<
  C,
  F,
  Include
> &
  Pick<Query, "limit" | "cursor">;

interface CollectionClient<
  C extends Options,
  N extends Name<C>,
  F extends Fields = FieldsOf<C, N>,
> {
  readonly drafts: Drafts<C, N>;
  /**
   * Removes an entry in every language, with its history. Nothing brings it back. It is refused
   * while visitors can see the entry, or will because staff scheduled it.
   */
  delete(id: string, draft: Reviewed<C>): Promise<SiteDeletion>;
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
  /** Every published entry that matches, for a `for await` loop. It reads 100 at a time. */
  all<const Include extends References<F> = never>(
    query?: Selection<C, F, Include>,
  ): AsyncIterable<ContentEntry<C, N, Include>>;
}

/** What staff see in Studio. Keep it away from visitors. */
export interface ContentDraft<C extends Options, N extends Name<C>> {
  readonly id: string;
  readonly collection: N;
  readonly locale: C["locales"][number];
  /** Changes on every save. Send it back with the change that follows. */
  readonly version: string;
  readonly updatedAt: Date;
  /** Whether visitors can see a published version in this language. */
  readonly published: boolean;
  readonly data: Data<FieldsOf<C, N>, true>;
}

/** A draft may be incomplete. `null` clears a field and `undefined` leaves it alone. */
type DraftValues<F extends Fields> = {
  readonly [K in keyof F]?: ValueOf<F[K]> | null | undefined;
};
interface InLanguage<C extends Options> {
  /** The default language if you leave it out. */
  readonly locale?: C["locales"][number];
}
type Reviewed<C extends Options> = InLanguage<C> & { readonly version: string };

type Saved<D> = { readonly status: "saved"; readonly draft: D };
type Invalid = {
  readonly status: "invalid";
  /** `required`, `invalid`, `reference`, `media` or `unique`, by field. */
  readonly errors: Readonly<Record<string, string>>;
};
export type DraftChange<C extends Options, N extends Name<C>> =
  | Saved<ContentDraft<C, N>>
  | Invalid
  /** `conflict` means the draft or the site's fields changed after this version was read. */
  | { readonly status: "conflict" | "missing" };

/** Reads and writes drafts. Visitors see nothing of it until staff publish. */
export interface Drafts<C extends Options, N extends Name<C>, F extends Fields = FieldsOf<C, N>> {
  get(id: string, options?: InLanguage<C>): Promise<ContentDraft<C, N> | null>;
  /** The latest change first, up to 100 at a time. The default is 25. */
  list(
    query?: InLanguage<C> & { readonly limit?: number; readonly cursor?: string },
  ): Promise<Pick<Page, "nextCursor"> & { readonly items: readonly ContentDraft<C, N>[] }>;
  create(values: DraftValues<F>, options?: InLanguage<C>): Promise<DraftChange<C, N>>;
  /** Creates the draft once for this key. A repeat returns the draft as it is now. */
  createIfAbsent(
    key: string,
    values: DraftValues<F>,
    options?: InLanguage<C>,
  ): Promise<
    | (Saved<ContentDraft<C, N>> & { readonly created: boolean })
    | Exclude<DraftChange<C, N>, Saved<ContentDraft<C, N>>>
  >;
  update(
    id: string,
    change: Reviewed<C> & { readonly changes: DraftValues<F> },
  ): Promise<DraftChange<C, N>>;
}

export type Preview<C extends Options> = {
  [N in Name<C>]: ContentEntry<C, N, never, true> & Pick<Entry, "previewImages">;
}[Name<C>];

export type ContentClient<C extends Options> = {
  readonly [N in Name<C>]: CollectionClient<C, N>;
} & {
  preview(token: string, options?: { fallback?: boolean }): Promise<Preview<C> | null>;
};
