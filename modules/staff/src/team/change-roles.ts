import { permissionsIn, withWhatComes } from "@repo/definition";
import { write } from "@repo/definition/texts";
import type { InputOf } from "@repo/module/contract";
import { Call, Database, staffReader, staffRefusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { team } from "../contract/index.ts";
import { ownerRole } from "../contract/role.ts";
import { forStaff } from "../texts/staff/index.ts";
import {
  accessChanged,
  countPeople,
  describePermission,
  permissionsOfRole,
  readRoles,
} from "./roles.ts";

export const listRoles = Effect.gen(function* () {
  const { definition } = (yield* Call).release;
  const reader = yield* staffReader;
  const counts = yield* countPeople;
  const all = yield* readRoles;
  return {
    studio: definition.studio ?? {},
    roles: yield* Effect.forEach([...all.values()], ({ id, label, help, lost = [] }) =>
      Effect.map(permissionsOfRole(all, id), (can) => ({
        id,
        label: write(label, reader),
        help: help && write(help, reader),
        can,
        lost: lost.map((one) => write(describePermission(definition, one), reader)),
        people: counts.get(id)?.people ?? 0,
      })),
    ),
    permissions: [...permissionsIn(definition)].map(([name, comesWith]) => ({
      name,
      label: write(describePermission(definition, name), reader),
      comesWith,
    })),
  };
});

const ownerStays = () => staffRefusal("invalid", forStaff.said("role.owner"));

/** What isn't in the list is refused, and so is "staff.edit", which only an owner has. */
export const saveRole = Effect.fnUntraced(function* ({
  id,
  ...role
}: InputOf<typeof team, "save_role">) {
  if (id === ownerRole) return yield* ownerStays();
  const label = role.label.replaceAll(/[\s\p{Cc}]+/gu, " ").trim();
  if (!label || label.length > 60)
    return yield* staffRefusal("invalid", forStaff.said("role.name"), { fields: ["label"] });
  const { definition } = (yield* Call).release;
  const known = permissionsIn(definition);
  if (!role.can.length || !role.can.every((one) => known.has(one)))
    return yield* staffRefusal(
      "invalid",
      role.can.length ? forStaff.said("role.changed") : forStaff.said("role.empty"),
      { fields: ["can"] },
    );
  const { sql } = yield* Database;
  const can = JSON.stringify(withWhatComes(definition, role.can));
  yield* sql`INSERT INTO staff_roles (id, label, can) VALUES (${id}, ${label}, ${can})
    ON CONFLICT (id) DO UPDATE SET label = excluded.label, can = excluded.can, lost = NULL`;
  yield* accessChanged(sql);
});

export const deleteRole = Effect.fnUntraced(function* ({
  id,
}: InputOf<typeof team, "delete_role">) {
  if (id === ownerRole) return yield* ownerStays();
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const [used] = yield* sql`SELECT 1 FROM staff_users WHERE role = ${id}
    UNION ALL SELECT 1 FROM staff_assignments WHERE role = ${id}
    UNION ALL SELECT 1 FROM staff_invitations WHERE role = ${id} AND expires_at > ${now} LIMIT 1`;
  if (used) return yield* staffRefusal("in_use", forStaff.said("role.inUse"));
  // The row stays, because the site may bring a role with this ID each time.
  yield* sql`INSERT INTO staff_roles (id, label, can) VALUES (${id}, '', NULL)
    ON CONFLICT (id) DO UPDATE SET can = NULL`;
  yield* accessChanged(sql);
});
