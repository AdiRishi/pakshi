import type {
  ContentConfig,
  Entry,
  Field,
  Fields,
  Page,
  Query,
  Values,
} from "@repo/content-contract/site";

export type Options = Omit<ContentConfig, "id">;
type Name<C extends Options> = keyof C["collections"] & string;
type Ref = Extract<Field, { type: "reference" }>;
type FieldsOf<C extends Options, N extends Name<C>> = C["collections"][N]["fields"];

type Block<Variants extends Readonly<Record<string, Fields>>, Draft extends boolean> = {
  [Kind in keyof Variants]: {
    readonly type: Kind;
    readonly data: Data<Variants[Kind], Draft>;
  };
}[keyof Variants];

type Value<F extends Field, Draft extends boolean = false> = F extends { type: "number" }
  ? number
  : F extends { type: "boolean" }
    ? boolean
    : F extends { type: "datetime" }
      ? Date
      : F extends { type: "richText" }
        ? Values
        : F extends { type: "group" }
          ? Data<F["fields"], Draft>
          : F extends { type: "blocks" }
            ? readonly Block<F["blocks"], Draft>[]
            : string;

type RequiredKeys<F extends Fields, Draft extends boolean> = Draft extends true
  ? never
  : {
      [K in keyof F]: F[K] extends { required: true } ? K : never;
    }[keyof F];

type Data<F extends Fields, Draft extends boolean> = {
  readonly [K in Exclude<RequiredKeys<F, Draft>, References<F>>]: Value<F[K], Draft>;
} & {
  readonly [K in Exclude<keyof F, RequiredKeys<F, Draft> | References<F>>]?: Value<F[K], Draft>;
} & {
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

type Keys<F extends Fields, T extends Field["type"]> = {
  [K in keyof F & string]: F[K]["type"] extends T ? K : never;
}[keyof F & string];

type Sortable = "text" | "datetime" | "number" | "boolean" | "media";
type References<F extends Fields> = Keys<F, "reference">;
export type ReferencesTo<C extends Options> = {
  readonly [N in Name<C>]: {
    readonly fields: {
      readonly [K in References<FieldsOf<C, N>>]: { readonly collection: Name<C> };
    };
  };
};

type Range<T> = { readonly gte: T; readonly lte?: T } | { readonly gte?: T; readonly lte: T };

type Filter<F extends Field> =
  | Value<F>
  | (F["type"] extends "text" | "number" | "datetime" ? Range<Value<F>> : never);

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
