import { isOfShop } from "./shop.ts";
import type { SiteDefinition } from "./site.ts";

/** The roles Pakshi offers besides the owner and the site's own roles. */
export const starterRoles = ["manager", "packer", "editor", "writer", "bookkeeper"] as const;
export type StarterRole = (typeof starterRoles)[number];

/** What staff can be allowed to do in the parts of Pakshi itself. */
export const partPermissions = [
  "website.read",
  "website.edit",
  "website.publish",
  "people.read",
  "people.edit",
  "people.export",
  "payments.read",
  "payments.record",
  "payments.refund",
  "orders.read",
  "orders.fulfil",
  "orders.edit",
  "products.read",
  "products.edit",
  "products.publish",
  "prices.edit",
  "stock.edit",
  "activity.read",
  "website.analytics",
  "settings.edit",
  "settings.email_copies",
  /** The team and its roles. Only an owner has it, and no role can. */
  "staff.edit",
] as const;
export type PartPermission = (typeof partPermissions)[number];

export const verbs = ["read", "edit", "publish"] as const;
export type Verb = (typeof verbs)[number];

export type ModulePermission = `${string}-${string}.${string}`;

export function moduleIdProblem(id: string) {
  if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/u.test(id))
    return `The module "${id}" needs an ID of its own, with a hyphen, such as "acme-reviews".`;
  if (id.startsWith("pakshi-"))
    return `The module "${id}" can't begin with "pakshi-", because Pakshi's own tables do. Begin the ID with your own name.`;
  return undefined;
}

export const isModulePermission = (id: string, name: string): name is ModulePermission =>
  moduleIdProblem(id) === undefined &&
  name.startsWith(`${id}.`) &&
  /^[a-z][a-z0-9_]*$/iu.test(name.slice(id.length + 1));

/** One of Pakshi's, `<collection>.<verb>`, or one that the site brings in `permissions`. */
export type Permission = PartPermission | `${string}.${string}`;

/** What a button or a report asks of staff: one permission, or several that they must all have. */
export type Needs = "any staff" | Permission | readonly Permission[];

/**
 * No collection can have one of these names, because its permissions would be taken for Pakshi's. The
 * last two are here because agents and people expect a part of that name.
 */
export const partNames: ReadonlySet<string> = new Set([
  ...partPermissions.map((name) => name.slice(0, name.indexOf("."))),
  "accounts",
  "customers",
]);

/** What one member of staff may do at this moment. */
export interface StaffRights {
  /** Every permission that they have, also those that come with another one. */
  readonly permissions: readonly Permission[];
  readonly hasAuthenticator: boolean;
  /** This time they sent a code from it, too. */
  readonly passedSecondStep: boolean;
}

/** Whoever pressed a button of the site, for all that its code does then. */
export interface PressedBy extends StaffRights {
  readonly id: string;
  readonly name: string;
  /** Names this press, so that all it does can be shown together. */
  readonly press: string;
  /** What the button says. `null` if it wasn't a button, such as for a report. */
  readonly button: string | null;
  /** Only valid while the Runtime waits for this audience. */
  readonly selection?: string;
  /** The result of a report or tile goes directly to the staff member. */
  readonly forReport?: true;
  /** The record or the entry that they pressed it on. */
  readonly record?: {
    readonly collection: string;
    readonly id: string;
    /** The stable name, independent of the label. Older handlers only sent attribution. */
    readonly action?: string;
    /** An unscoped workflow still requires these permissions if its button changes or disappears. */
    readonly needs?: readonly Permission[];
    /** The saved target of a scoped action, before sending the record to the site. */
    readonly scope?: {
      readonly directory: string;
      readonly key: string;
      readonly target: string;
      readonly version: string;
    };
  };
}

export const permissionOn = (collection: string, verb: Verb): Permission =>
  isOfShop(collection) ? `products.${verb}` : `${collection}.${verb}`;

const isContent = ({ made }: SiteDefinition["collections"][string]) =>
  made === "content" || made === "single";

type Described = Pick<
  SiteDefinition,
  "collections" | "payments" | "shop" | "permissions" | "modules" | "extensions"
>;

/** Staff grants keep the same names when the site renames an extension. */
export function extensionPermissions({ extensions = [] }: Pick<SiteDefinition, "extensions">) {
  const grants = new Map<Permission, string>();
  for (const { id, permissions } of extensions)
    for (const [name, label] of Object.entries(permissions))
      if (isPermissionName(name)) grants.set(`${id}/${name}`, label);
  return grants;
}

/**
 * Everything that a role on this site can have, with what comes with each. Whoever edits the whole
 * website edits each of its collections, also one that the site gets later.
 */
export function permissionsIn({
  collections,
  payments,
  shop,
  permissions = {},
  modules = {},
  extensions = [],
}: Described): ReadonlyMap<Permission, readonly Permission[]> {
  const theirs = Object.entries(collections).filter(
    ([name, { staff }]) => !isOfShop(name) && staff !== "hidden",
  );
  const website = theirs.filter(([, collection]) => isContent(collection)).map(([name]) => name);
  const all: [Permission, readonly Permission[]][] = [
    ["people.read", []],
    ["people.edit", ["people.read"]],
    ["people.export", ["people.read"]],
    ["activity.read", []],
    ["website.analytics", []],
    ["settings.edit", []],
    ["settings.email_copies", []],
  ];
  if (website.length)
    all.push(
      ["website.read", website.map((name) => permissionOn(name, "read"))],
      ["website.edit", ["website.read", ...website.map((name) => permissionOn(name, "edit"))]],
      [
        "website.publish",
        ["website.edit", ...website.map((name) => permissionOn(name, "publish"))],
      ],
    );
  if (payments)
    all.push(
      ["payments.read", []],
      ["payments.record", ["payments.read"]],
      ["payments.refund", ["payments.read"]],
    );
  if (shop)
    all.push(
      ["orders.read", []],
      ["orders.fulfil", ["orders.read"]],
      ["orders.edit", ["orders.read", "payments.read"]],
      ["products.read", []],
      ["products.edit", ["products.read"]],
      ["products.publish", ["products.edit"]],
      ["prices.edit", ["products.read", "payments.read"]],
      // The page for stock lists the products.
      ["stock.edit", ["products.read"]],
    );
  for (const [name, collection] of theirs) {
    all.push(
      [permissionOn(name, "read"), []],
      [permissionOn(name, "edit"), [permissionOn(name, "read")]],
    );
    // Somebody approves the records that visitors write, as content is published.
    if (isContent(collection) || collection.moderated)
      all.push([permissionOn(name, "publish"), [permissionOn(name, "edit")]]);
  }
  for (const name of Object.keys(permissions)) if (isPermissionName(name)) all.push([name, []]);
  for (const name of extensionPermissions({ extensions }).keys()) all.push([name, []]);
  for (const { id, permissions: grants = {} } of Object.values(modules))
    for (const name of Object.keys(grants)) if (isModulePermission(id, name)) all.push([name, []]);
  return new Map(all);
}

/**
 * What a member of staff needs to see a collection in Studio. One that Studio shows to nobody, or
 * that the site no longer has, is for whoever decides about the staff.
 */
export function permissionToSee(site: Described, collection: string): Permission {
  const permission = permissionOn(collection, "read");
  return permissionsIn(site).has(permission) ? permission : "staff.edit";
}

/** Two words with a dot between them, such as "results.read". */
export const isPermissionName = (name: string): name is `${string}.${string}` =>
  /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/iu.test(name);

/** These, with everything that comes with them. What the site doesn't have any more is left out. */
export function withWhatComes(site: Described, chosen: readonly Permission[]) {
  const known = permissionsIn(site);
  const all = new Set<Permission>();
  const add = (permission: Permission) => {
    const others = known.get(permission);
    if (!others || all.has(permission)) return;
    all.add(permission);
    others.forEach(add);
  };
  chosen.forEach(add);
  return [...all];
}
