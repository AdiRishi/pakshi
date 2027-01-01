import * as Schema from "effect/Schema";

const id = Schema.String.check(Schema.isUUID());
const count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const ceiling = Schema.NullOr(count);

export const SearchAdministrator = Schema.Struct({ accountId: id, grant: id });
export const SearchSites = Schema.Array(
  Schema.Struct({
    projectId: id,
    organizationId: id,
    ownership: count,
  }),
);

const defaults = { installation: ceiling, organization: ceiling, site: ceiling };
const Defaults = Schema.Struct(defaults);
const Exception = Schema.Struct({
  projectId: id,
  limit: ceiling,
  expires: Schema.NullOr(count),
});

const SearchEdit = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("defaults"), ...defaults }),
  Schema.Struct({ kind: Schema.Literal("exception"), ...Exception.fields }),
  Schema.Struct({ kind: Schema.Literal("inherit"), projectId: id }),
  Schema.Struct({ kind: Schema.Literal("undo") }),
]);
export type SearchEdit = typeof SearchEdit.Type;

export const SearchRequest = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("read") }),
  Schema.Struct({
    kind: Schema.Literal("review"),
    revision: count,
    edit: SearchEdit,
    reason: Schema.String.check(Schema.isTrimmed(), Schema.isBetweenLength(1, 500)),
  }),
  Schema.Struct({ kind: Schema.Literal("apply"), token: id }),
]);
export type SearchRequest = typeof SearchRequest.Type;

/** Remote pages per UTC month, mail recipients per day or submitted audio seconds per UTC day. Null observes without a ceiling. Zero stops new starts. */
export type SearchPolicy = typeof Defaults.Type & {
  readonly exceptions: readonly (typeof Exception.Type)[];
};

export interface SearchChange {
  readonly revision: number;
  readonly at: number;
  readonly accountId: string;
  readonly reason: string;
  readonly edit: SearchEdit;
}

interface Counter {
  readonly used: number;
  readonly refused: number;
  readonly limit: number | null;
  readonly remaining: number | null;
  readonly until?: number;
  readonly pending?: boolean;
}

export interface SearchReport {
  readonly policy: SearchPolicy;
  readonly until: number;
  readonly installation: Counter;
  readonly sites: readonly {
    readonly projectId: string;
    readonly combined?: boolean;
    readonly site: Counter;
    readonly organization: Counter;
    readonly remaining: number | null;
  }[];
}

export type SearchResult =
  | ({
      readonly kind: "current";
      readonly revision: number;
      readonly history: readonly SearchChange[];
    } & SearchReport)
  | ({
      readonly kind: "review";
      readonly token: string;
      readonly revision: number;
      readonly reason: string;
    } & SearchReport)
  | { readonly kind: "applied"; readonly revision: number }
  | { readonly kind: "stale" };

export type SearchControl = {
  readonly searchAllowances: (
    administrator: typeof SearchAdministrator.Type,
    sites: typeof SearchSites.Type,
    request: SearchRequest,
    authorize: () => Promise<boolean>,
  ) => Promise<SearchResult>;
};
