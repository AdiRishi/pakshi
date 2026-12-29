import type { ModulePermission, PartPermission } from "@repo/definition";
import type { Problem } from "@repo/module/site";

import type { AddedModule, ModulePermissionOf } from "./added-module.ts";
import type { SiteDefinition } from "./site-definition.ts";

type NamesOf<D, Shape> = {
  [N in keyof D]: D[N] extends Shape ? N : never;
}[keyof D] &
  string;

type ContentIn<D> = NamesOf<D, { made: "content" | "single" }>;
export type StudioCollection<D> = Exclude<keyof D & string, NamesOf<D, { staff: "hidden" }>>;

type InstalledPermission<M> = M extends AddedModule<infer C> ? ModulePermissionOf<C> : never;

type PermissionsFor<Part extends string> = Extract<PartPermission, `${Part}.${string}`>;

/**
 * What staff can be allowed to do, always as `<collection or part>.<verb>`. "website" is all content
 * together, also what you add later, and the name of one collection is for that one alone. "people"
 * is everybody whom the business knows. Without "payments.read" somebody sees no amount anywhere in
 * Studio. "payments.refund" also asks for a code from their phone each time. Only an owner has
 * "staff.edit".
 */
export type PermissionOf<S extends SiteDefinition> =
  | `${StudioCollection<S["data"]>}.${"read" | "edit"}`
  | `${ContentIn<S["data"]> | NamesOf<S["data"], { moderated: true }>}.publish`
  | ([ContentIn<S["data"]>] extends [never] ? never : PermissionsFor<"website">)
  | PermissionsFor<"people" | "activity" | "settings" | "staff">
  | (S["payments"] extends object ? PermissionsFor<"payments"> : never)
  | (S["shop"] extends object ? PermissionsFor<"orders" | "products" | "prices" | "stock"> : never)
  | InstalledPermission<NonNullable<S["modules"]>[keyof S["modules"]]>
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

export type PermissionCheck<P> = {
  readonly [Name in keyof P]: Name extends ModulePermission
    ? Problem<`Only an installed module can declare "${Name}". Remove it from the site's permissions.`>
    : P[Name];
};

/** Every name in a role is a permission of this site. An owner's own can't be given away. */
export type RoleCheck<S extends SiteDefinition, R> = {
  readonly [N in keyof R]: {
    readonly label: string;
    readonly can: readonly Exclude<PermissionOf<S>, "staff.edit">[];
  };
};
