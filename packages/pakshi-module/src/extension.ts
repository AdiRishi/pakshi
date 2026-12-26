import {
  extensionFrom,
  type Collections,
  type Currency,
  type DataCheck,
  type Extension,
  type Fields,
  type New,
  type Read,
  type Site,
} from "pakshi/extension";

type Needs = "accounts" | "payments" | "email";
type Host<D extends Collections, N extends Needs> = Site<
  { name: string; timeZone: string; languages: readonly [string]; data: D } & ([N] extends [never]
    ? {}
    : { email: { from: string } }) &
    ("accounts" extends N ? { accounts: { join: "anyone" } } : {}) &
    ("payments" extends N
      ? { payments: { currencies: { readonly [C in Currency]: "stripe" } } }
      : {})
>;
type Own<D extends Collections, E extends Record<string, Fields>, N extends Needs> = Pick<
  Host<D, N>,
  | "data"
  | "batch"
  | "accounts"
  | "access"
  | "payments"
  | "email"
  | "now"
  | "today"
  | "at"
  | "url"
  | "on"
  | "job"
  | "action"
  | "report"
  | "tile"
> & {
  /** For handlers and jobs, where there is no visitor. */
  readonly system: Omit<Host<D, N>["system"], "accounts"> & {
    /** Without `add`, because only the site knows which fields its accounts must have. */
    readonly accounts: "accounts" extends N
      ? Omit<Host<D, N>["system"]["accounts"], "add">
      : Host<D, N>["system"]["accounts"];
  };
  /** Sends one of the extension's events to the site. */
  emit<N extends keyof E & string>(event: N, values: New<E[N]>): Promise<void>;
};

/**
 * A feature that other sites can add. `own` is the same client that a site has, but it only sees the
 * extension's own `data`. What `setup` returns becomes `site.extensions.<name>`.
 */
export const defineExtension =
  <
    Options,
    const D extends Collections,
    Methods,
    const E extends Record<string, Fields> = {},
    const N extends Needs = never,
  >({
    id,
    data,
    needs = [],
    events,
    setup,
  }: {
    /** Permanent. Its data belongs to this name. */
    id: string;
    data: D & DataCheck<NoInfer<D>, "accounts" extends NoInfer<N> ? true : false>;
    /** Features that the site must have. You get `own.system.accounts` and `own.payments`, which work with your own data. A sale in a currency that the site doesn't collect is refused as "invalid", before anything is held. */
    needs?: readonly N[];
    events?: E;
    setup: (own: Own<D, E, N>, options: Options) => Methods;
  }) =>
  (options: Options): Extension<Methods, { [K in keyof E]: Read<E[K], true> }, N> =>
    extensionFrom({
      id,
      data,
      needs,
      events: events ?? {},
      setup: (own: Own<D, E, N>) => setup(own, options),
    });
