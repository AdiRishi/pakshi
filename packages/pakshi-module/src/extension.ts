import {
  extensionFrom,
  type Collections,
  type CollectionPermission,
  type Currency,
  type DataCheck,
  type EventCheck,
  type Extension,
  type ExtensionPermissionCheck,
  type Fields,
  type EventFields,
  type Site,
} from "pakshi/extension";

type Needs = "accounts" | "payments" | "email" | "shop";
type Permissions = Readonly<Record<string, string>>;
type Host<
  D extends Collections,
  N extends Needs,
  P extends Permissions,
  E extends Record<string, Fields> = {},
> = Site<
  {
    name: string;
    timeZone: string;
    languages: readonly [string];
    data: D;
    permissions: P;
    events: E;
  } & ([N] extends [never] ? {} : { email: { from: string } }) &
    ("accounts" extends N ? { accounts: { join: "anyone" } } : {}) &
    ("payments" extends N
      ? { payments: { currencies: { readonly [C in Currency]: "stripe" } } }
      : {}) &
    ("shop" extends N ? { shop: { deliverTo: readonly string[] } } : {})
>;
type Own<
  D extends Collections,
  E extends Record<string, Fields>,
  N extends Needs,
  P extends Permissions,
> = Pick<
  Host<D, N, P>,
  | "data"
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
  | "check"
  | "report"
  | "tile"
> &
  // Its own events come to the site. So it can send them, and not hear them.
  Pick<Host<D, N, P, E>, "batch" | "emit"> & {
    /** For handlers and jobs, where there is no visitor. */
    readonly system: Omit<Host<D, N, P>["system"], "accounts" | "batch"> &
      Pick<Host<D, N, P, E>["system"], "batch"> & {
        /** Without `add`, because only the site knows which fields its accounts must have. */
        readonly accounts: "accounts" extends N
          ? Omit<Host<D, N, P>["system"]["accounts"], "add">
          : Host<D, N, P>["system"]["accounts"];
      };
  };

/**
 * A feature that other sites can add. `own` is the same client that a site has, but it only sees the
 * extension's own `data`. What `setup` returns becomes `site.extensions.<name>`.
 */
export const defineExtension =
  <
    Options,
    const ID extends string,
    const D extends Collections,
    Methods,
    const E extends Record<string, Fields> = {},
    const N extends Needs = never,
    const P extends Permissions = {},
  >({
    id,
    data,
    needs = [],
    permissions,
    events,
    setup,
  }: {
    /** Permanent. Its data belongs to this name. */
    id: ID;
    /** Extra staff permissions with labels for role editors, as in { "tickets.approve": "Approve tickets" }. */
    permissions?: P & ExtensionPermissionCheck<NoInfer<D>, NoInfer<P>>;
    data: D &
      DataCheck<
        NoInfer<D>,
        "accounts" extends NoInfer<N> ? true : false,
        never,
        true,
        "shop" extends NoInfer<N> ? true : false,
        string,
        true
      >;
    /** Features that the site must have. You get `own.system.accounts` and `own.payments`, which work with your own data. With `"shop"`, a field can point at `"shop/products"`. A sale in a currency that the site doesn't collect is refused as "invalid", before anything is held. */
    needs?: readonly N[];
    events?: E & EventCheck<NoInfer<E>>;
    setup: (own: Own<D, E, N, P>, options: Options) => Methods;
  }) =>
  (
    options: Options,
  ): Extension<
    Methods,
    { [K in keyof E]: EventFields<E[K]> },
    N,
    `${ID}/${CollectionPermission<D> | (keyof P & string)}`
  > =>
    extensionFrom({
      id,
      data,
      needs,
      permissions: permissions ?? {},
      events: events ?? {},
      setup: (own: Own<D, E, N, P>) => setup(own, options),
    });
