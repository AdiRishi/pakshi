import { permissionsIn, type SiteDefinition } from "@repo/definition";
import { PermissionSchema } from "@repo/definition/schema";
import { Call, Database, type FindAttention, type Noticed } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { forStaff } from "../texts/staff/index.ts";
import { describePermission } from "./roles.ts";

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
    const rights = {
      all: lost.map((one) =>
        forStaff.said("quoted", { name: describePermission(definition, one) }),
      ),
    };
    return {
      needs: "staff.edit",
      section: "problem",
      title: forStaff.said("role.lost", { label }),
      detail: forStaff.said("role.lostWhy", { rights }),
      count: null,
      at: null,
      by: null,
      opens: null,
    };
  });
});
