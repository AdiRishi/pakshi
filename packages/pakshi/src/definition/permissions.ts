import type { Problem } from "@repo/module/site";

import type { SiteDefinition } from "./site-definition.ts";

type NamesOf<D, Shape> = {
  [N in keyof D]: D[N] extends Shape ? N : never;
}[keyof D] &
  string;

type ContentIn<D> = NamesOf<D, { made: "content" | "single" }>;
type VisibleIn<D> = Exclude<keyof D & string, NamesOf<D, { staff: "hidden" }>>;

/**
 * What staff can be allowed to do, always as `<collection or part>.<verb>`. "website" is all content
 * together, also what you add later, and the name of one collection is for that one alone. "people"
 * is everybody whom the business knows. Without "payments.read" somebody sees no amount anywhere in
 * Studio. "payments.refund" also asks for a code from their phone each time. Only an owner has
 * "staff.edit".
 */
export type PermissionOf<S extends SiteDefinition> =
  | `${VisibleIn<S["data"]>}.${"read" | "edit"}`
  | `${ContentIn<S["data"]> | NamesOf<S["data"], { moderated: true }>}.publish`
  | ([ContentIn<S["data"]>] extends [never]
      ? never
      : "website.read" | "website.edit" | "website.publish")
  | "people.read"
  | "people.edit"
  | "people.export"
  | "activity.read"
  | "settings.edit"
  | "staff.edit"
  | (S["payments"] extends object ? "payments.read" | "payments.record" | "payments.refund" : never)
  | (S["shop"] extends object
      ? | "orders.read"
        | "orders.fulfil"
        | "orders.edit"
        | "products.read"
        | "products.edit"
        | "products.publish"
        | "prices.edit"
        | "stock.edit"
      : never)
  | (keyof S["permissions"] & string);

/** What to write for a name that isn't a permission. Studio's own words for one are a likely guess. */
type NotAPermission<N> = N extends "money" | "money.see" | "money.read"
  ? 'Studio calls it "See money", and the permission is "payments.read".'
  : `"${N & string}" isn't a permission of this site. A permission is "<collection or part>.<verb>", as in "bookings.edit" or "payments.read". "any staff" is for everybody in Studio.`;
type OneNeed<S extends SiteDefinition, N> =
  N extends PermissionOf<S> ? N : Problem<NotAPermission<N>>;
/**
 * `needs` as it was written: one permission, several that somebody must all have, or "any staff".
 * A name that isn't a permission of this site gets a sentence at that name.
 */
export type NeedsOf<S extends SiteDefinition, N> = N extends "any staff"
  ? N
  : N extends readonly unknown[]
    ? { readonly [I in keyof N]: OneNeed<S, N[I]> }
    : OneNeed<S, N>;

/** Every name in a role is a permission of this site. An owner's own can't be given away. */
export type RoleCheck<S extends SiteDefinition, R> = {
  readonly [N in keyof R]: {
    readonly label: string;
    readonly can: readonly Exclude<PermissionOf<S>, "staff.edit">[];
  };
};
