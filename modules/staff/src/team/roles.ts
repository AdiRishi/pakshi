import {
  labelOf,
  type Permission,
  permissionsIn,
  type SiteDefinition,
  withWhatComes,
} from "@repo/definition";
import { PermissionSchema } from "@repo/definition/schema";
import { type Reader, type Said, write } from "@repo/definition/texts";
import { Call, Database, rowsOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { ownerRole } from "../contract/role.ts";
import { forStaff } from "../texts/staff/index.ts";

export interface Role {
  readonly id: string;
  /** A text of Pakshi, or what the site or an owner wrote. */
  readonly label: Said;
  readonly help: Said | null;
  readonly can: readonly Permission[];
  /** What a release took from it, because the site no longer had it. */
  readonly lost?: readonly Permission[];
}

const owner: Omit<Role, "can"> = {
  id: ownerRole,
  label: forStaff.said("roles.owner"),
  help: forStaff.said("roles.ownerHelp"),
};

/** The roles that a site starts with, for what it has. An owner can change and delete them. */
function readyRoles(site: SiteDefinition): readonly Role[] {
  const all = [...permissionsIn(site).keys()];
  const ready: readonly Role[] = [
    {
      id: "manager",
      label: forStaff.said("roles.manager"),
      help: forStaff.said("roles.managerHelp"),
      can: all.filter((one) => one !== "settings.edit"),
    },
    {
      id: "packer",
      label: forStaff.said("roles.packer"),
      help: forStaff.said("roles.packerHelp"),
      can: ["orders.fulfil", "stock.edit"],
    },
    {
      id: "editor",
      label: forStaff.said("roles.editor"),
      help: forStaff.said("roles.editorHelp"),
      can: ["website.publish", "products.publish"],
    },
    {
      id: "writer",
      label: forStaff.said("roles.writer"),
      help: forStaff.said("roles.writerHelp"),
      can: ["website.edit", "products.edit"],
    },
    {
      id: "bookkeeper",
      label: forStaff.said("roles.bookkeeper"),
      help: forStaff.said("roles.bookkeeperHelp"),
      can: ["payments.read", "orders.read"],
    },
  ];
  const own = Object.entries(site.roles ?? {}).map(([id, { label, can }]): Role => ({
    id,
    label,
    help: null,
    can,
  }));
  // A bookkeeper of a site without payments would see orders that don't exist either.
  const known = new Set(all);
  const useful = ready.map((role) => ({ ...role, can: role.can.filter((one) => known.has(one)) }));
  return [...new Map([...useful, ...own].map((role) => [role.id, role])).values()].filter(
    ({ can }) => can.length,
  );
}

const Permissions = Schema.fromJsonString(Schema.Array(PermissionSchema));
const readStored = rowsOf(
  Schema.Struct({
    id: Schema.String,
    label: Schema.String,
    /** `null` for a role of the site or of Pakshi that an owner deleted. */
    can: Schema.NullOr(Permissions),
    lost: Schema.NullOr(Permissions),
  }),
);

/** Every role by its ID, the owner's first. What an owner saved wins over what the site brings. */
export const readRoles = Effect.gen(function* () {
  const { sql } = yield* Database;
  const { definition } = (yield* Call).release;
  const stored = yield* readStored(
    sql`SELECT id, label, can, lost FROM staff_roles ORDER BY label`,
  );
  const roles = new Map(readyRoles(definition).map((role) => [role.id, role]));
  for (const { id, label, can, lost } of stored)
    if (can) roles.set(id, { id, label, help: null, can, lost: lost ?? [] });
    else roles.delete(id);
  const all: Role = { ...owner, can: [...permissionsIn(definition).keys(), "staff.edit"] };
  return new Map([[ownerRole, all], ...roles]);
});

const readCounts = rowsOf(
  Schema.Struct({ role: Schema.String, people: Schema.Int, invitations: Schema.Int }),
);

/** Includes colleagues and outstanding invitations, even for roles the site no longer defines. */
export const countPeople = Effect.gen(function* () {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const counts = yield* readCounts(sql`SELECT role, count(*) AS people, sum(invited) AS invitations
    FROM (
      SELECT role, 0 AS invited FROM staff_users
      UNION ALL SELECT role, 1 FROM staff_invitations WHERE expires_at > ${now}
    ) GROUP BY role`);
  return new Map(counts.map(({ role, people, invitations }) => [role, { people, invitations }]));
});

export const nameRole = (
  roles: ReadonlyMap<string, Pick<Role, "label">>,
  id: string,
  reader: Reader,
) => ({
  id,
  label: write(roles.get(id)?.label ?? forStaff.said("role.unavailable", { id }), reader),
});

/** What somebody with this role may do on the site as it is now. */
export const permissionsOfRole = Effect.fnUntraced(function* (
  roles: ReadonlyMap<string, Role>,
  id: string,
) {
  const can = roles.get(id)?.can ?? [];
  if (id === ownerRole) return can;
  return withWhatComes((yield* Call).release.definition, can);
});

/** Those of Pakshi. */
const ours = [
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
  "settings.edit",
] as const;
/** What anybody can do with a collection of the site. */
const verbs = ["read", "edit", "publish"] as const;

/** The sentence that an owner reads when they compose a role. */
export function describePermission(
  { collections, permissions = {} }: SiteDefinition,
  name: Permission,
): Said {
  const known = ours.find((one) => one === name);
  if (known) return forStaff.said(`can.${known}`);
  if (permissions[name] !== undefined) return permissions[name];
  const [collection = "", last] = name.split(".");
  const verb = verbs.find((one) => one === last);
  const label = labelOf(collection, collections[collection] ?? {});
  if (!verb) return name;
  const isApproving = verb === "publish" && Boolean(collections[collection]?.moderated);
  return forStaff.said(isApproving ? "can.approve" : `can.${verb}`, { label });
}
