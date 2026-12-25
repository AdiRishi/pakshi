import { permissionsIn, type SiteDefinition } from "@repo/definition";
import { PermissionSchema } from "@repo/definition/schema";
import { Call, Database, type FindAttention, type Noticed } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { describePermission, say } from "./roles.ts";

/**
 * Takes out of the stored roles what this release doesn't have. If a later one has a collection of the
 * same name, that is another one, and nobody may read it because of the first.
 */
export const forgetPermissions = Effect.fnUntraced(function* (site: SiteDefinition) {
  const { sql } = yield* Database;
  const known = sql`(SELECT value FROM json_each(${JSON.stringify([...permissionsIn(site).keys()])}))`;
  return [
    sql<object>`UPDATE staff_roles SET
      can = (SELECT json_group_array(value) FROM json_each(can) WHERE value IN ${known}),
      lost = (SELECT json_group_array(value) FROM (
        SELECT value FROM json_each(coalesce(lost, '[]'))
        UNION SELECT value FROM json_each(can) WHERE value NOT IN ${known}))
      WHERE EXISTS (SELECT 1 FROM json_each(can) WHERE value NOT IN ${known})`,
  ];
});

const Row = Schema.Struct({
  label: Schema.String,
  lost: Schema.fromJsonString(Schema.Array(PermissionSchema)),
});

/** Tells owners which roles lost something, until they have saved the role again. */
export const findLostPermissions: FindAttention<Database> = Effect.gen(function* () {
  const { sql } = yield* Database;
  const { definition } = (yield* Call).release;
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Row,
    execute: () => sql`SELECT label, lost FROM staff_roles
      WHERE lost IS NOT NULL AND can IS NOT NULL ORDER BY label LIMIT 10`,
  });
  return (yield* Effect.orDie(read())).map(({ label, lost }): Noticed => {
    const names = (language: "en" | "fr") =>
      new Intl.ListFormat(language).format(
        lost.map((one) => `"${say(describePermission(definition, one), language)}"`),
      );
    return {
      needs: "staff.edit",
      section: "problem",
      title: { en: `The role ${label} can do less`, fr: `Le rôle ${label} permet moins` },
      detail: {
        en: `The website no longer has this, so it isn't in the role any more: ${names("en")}. Look at the role and save it.`,
        fr: `Le site n'a plus ceci, donc le rôle ne l'a plus non plus : ${names("fr")}. Vérifiez le rôle et enregistrez-le.`,
      },
      count: null,
      at: null,
      by: null,
      opens: null,
    };
  });
});
