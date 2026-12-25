import { permissionsIn, withWhatComes } from "@repo/definition";
import type { InputOf } from "@repo/module/contract";
import { Call, Database, staffRefusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import type { team } from "../contract/index.ts";
import { ownerRole } from "../contract/role.ts";
import { describePermission, permissionsOfRole, readRoles, say } from "./roles.ts";

const Count = Schema.Struct({ role: Schema.String, people: Schema.Int });

const countPeople = Effect.gen(function* () {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Count,
    execute: () => sql`SELECT role, count(*) AS people FROM (SELECT role FROM staff_users
      UNION ALL SELECT role FROM staff_invitations WHERE expires_at > ${now}) GROUP BY role`,
  });
  return new Map((yield* read()).map(({ role, people }) => [role, people]));
});

export const listRoles = Effect.gen(function* () {
  const { staff, release } = yield* Call;
  const { definition } = release;
  const language = staff?.language ?? "en";
  const people = yield* countPeople;
  const all = yield* readRoles;
  return {
    roles: yield* Effect.forEach([...all.values()], ({ id, label, help, lost = [] }) =>
      Effect.map(permissionsOfRole(all, id), (can) => ({
        id,
        label: say(label, language),
        help: help && help[language],
        can,
        lost: lost.map((one) => say(describePermission(definition, one), language)),
        people: people.get(id) ?? 0,
      })),
    ),
    permissions: [...permissionsIn(definition)].map(([name, comesWith]) => ({
      name,
      label: say(describePermission(definition, name), language),
      comesWith,
    })),
  };
});

const ownerStays = () =>
  staffRefusal("invalid", {
    en: "Nobody can change what an owner can do.",
    fr: "Personne ne peut changer ce que peut faire un propriétaire.",
  });

/** What isn't in the list is refused, and so is "staff.edit", which only an owner has. */
export const saveRole = Effect.fnUntraced(function* ({
  id,
  ...role
}: InputOf<typeof team, "save_role">) {
  if (id === ownerRole) return yield* ownerStays();
  const label = role.label.replaceAll(/[\s\p{Cc}]+/gu, " ").trim();
  if (!label || label.length > 60)
    return yield* staffRefusal(
      "invalid",
      {
        en: "Give the role a name of at most 60 characters.",
        fr: "Donnez au rôle un nom de 60 caractères au plus.",
      },
      { fields: ["label"] },
    );
  const { definition } = (yield* Call).release;
  const known = permissionsIn(definition);
  if (!role.can.length || !role.can.every((one) => known.has(one)))
    return yield* staffRefusal(
      "invalid",
      role.can.length
        ? {
            en: "The site has changed, and one of these isn't there any more. Open the role again.",
            fr: "Le site a changé, et l'un de ces droits n'existe plus. Ouvrez le rôle à nouveau.",
          }
        : {
            en: "Choose at least one thing that they can do.",
            fr: "Choisissez au moins une chose que ces personnes peuvent faire.",
          },
      { fields: ["can"] },
    );
  const { sql } = yield* Database;
  const can = JSON.stringify(withWhatComes(definition, role.can));
  yield* sql`INSERT INTO staff_roles (id, label, can) VALUES (${id}, ${label}, ${can})
    ON CONFLICT (id) DO UPDATE SET label = excluded.label, can = excluded.can, lost = NULL`;
});

export const deleteRole = Effect.fnUntraced(function* ({
  id,
}: InputOf<typeof team, "delete_role">) {
  if (id === ownerRole) return yield* ownerStays();
  const { sql, batch, guard } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  yield* batch([
    guard(
      "staff_role",
      sql`SELECT 1 WHERE EXISTS (SELECT 1 FROM staff_users WHERE role = ${id})
        OR EXISTS (SELECT 1 FROM staff_invitations WHERE role = ${id} AND expires_at > ${now})`,
    ),
    // The row stays, because the site may bring a role with this ID each time.
    sql`INSERT INTO staff_roles (id, label, can) VALUES (${id}, '', NULL)
      ON CONFLICT (id) DO UPDATE SET can = NULL`,
  ]).pipe(
    Effect.catchTag("RuleBroken", () =>
      staffRefusal("in_use", {
        en: "Somebody has this role. Give them another one first.",
        fr: "Quelqu'un a ce rôle. Donnez-lui-en d'abord un autre.",
      }),
    ),
  );
});
