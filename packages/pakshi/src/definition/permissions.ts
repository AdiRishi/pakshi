import type { Collection } from "@repo/module/site";

import type { SiteDefinition } from "./site-definition.ts";

type ContentIn<D> = {
  [N in keyof D]: D[N] extends Collection<"content" | "single", any, any, any, any, any, any>
    ? N
    : never;
}[keyof D] &
  string;

/**
 * What staff can be allowed to do, always as `<collection or part>.<verb>`. "website" is all content
 * together, also what you add later, and the name of one collection is for that one alone. "people"
 * is everybody whom the business knows. Without "payments.read" somebody sees no amount anywhere in
 * Studio. "payments.refund" also asks for a code from their phone each time. Only an owner has
 * "staff.edit".
 */
export type PermissionOf<S extends SiteDefinition> =
  | `${keyof S["data"] & string}.${"read" | "edit"}`
  | `${ContentIn<S["data"]>}.publish`
  | ([ContentIn<S["data"]>] extends [never]
      ? never
      : "website.read" | "website.edit" | "website.publish")
  | "people.read"
  | "people.edit"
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

/** One permission, several that somebody must all have, or "any staff". */
export type NeedsOf<S extends SiteDefinition> =
  | "any staff"
  | PermissionOf<S>
  | readonly PermissionOf<S>[];

/** Every name in a role is a permission of this site. An owner's own can't be given away. */
export type RoleCheck<S extends SiteDefinition, R> = {
  readonly [N in keyof R]: {
    readonly label: string;
    readonly can: readonly Exclude<PermissionOf<S>, "staff.edit">[];
  };
};
