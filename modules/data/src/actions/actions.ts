import type { Handlers, StaffRights } from "@repo/definition";
import { mayDo } from "@repo/module/runtime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { conditionOf } from "../conditions/sql.ts";
import type { Collection } from "../schema/layout.ts";
import { literal } from "../schema/text.ts";

type Action = Handlers["actions"][number];

/** The site's own buttons for one collection. */
export const actionsOn = ({ name }: Collection, { actions }: Handlers): readonly Action[] =>
  actions.filter(({ collection }) => collection === name);

export const allowedActions = (
  collection: Collection,
  handlers: Handlers,
  staff: StaffRights | null,
) => actionsOn(collection, handlers).filter(({ needs }) => mayDo(staff, needs));

/** Selects which of the actions fit a row of the collection. `alias` is that row. */
export function fittingColumn(collection: Collection, actions: readonly Action[], alias: string) {
  const conditions = actions.flatMap(({ name, when }) =>
    when ? [`WHEN ${literal(name)} THEN ${conditionOf(collection, when, alias)}`] : [],
  );
  const names = literal(JSON.stringify(actions.map(({ name }) => name)));
  if (!conditions.length) return names;
  return `(SELECT json_group_array(value) FROM json_each(${names})
    WHERE CASE value ${conditions.join(" ")} ELSE 1 END)`;
}

const readNames = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(Schema.String)));

/** The names in that column. */
export const fittingIn = (value: string | number | null | undefined): readonly string[] =>
  Option.getOrElse(readNames(value), () => []);
