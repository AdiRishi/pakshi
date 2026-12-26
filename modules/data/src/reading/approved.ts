import { CurrentAccount } from "@repo/accounts";
import type { Json } from "@repo/definition/wire";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";

import type { Row } from "../contract/index.ts";
import type { Collection } from "../schema/layout.ts";
import { literal } from "../schema/text.ts";
import { asksForThemselves, ofTheOwner } from "./scope.ts";

const states = ["approved", "waiting", "sent_back"] as const;

/** What `moderation` in a filter of the latest versions means. */
export const inState = ({ name }: Collection, wanted: Json) => {
  const state = states.find((one) => one === wanted);
  if (!state) return undefined;
  const others = `SELECT id FROM pakshi_moderated WHERE collection = ${literal(name)}`;
  return state === "approved"
    ? `e.id NOT IN (${others})`
    : `e.id IN (${others} AND state = ${literal(state)})`;
};

const nameOf = (account: Json) =>
  Predicate.hasProperty(account, "name") && Predicate.isString(account.name) ? account.name : null;

/** Leaves out whose a record is that everybody reads. Only their name may come with it. */
export const withoutOwners = Effect.fnUntraced(function* (
  { latest }: Collection,
  rows: readonly Row[],
) {
  if (!latest || !(yield* asksForThemselves)) return rows;
  const me = yield* (yield* CurrentAccount).id;
  return rows.map((row): Row => {
    if (me !== null && row["accountId"] === me) return row;
    return Object.fromEntries(
      Object.entries(row).map(([name, value]) => {
        if (ofTheOwner.includes(name)) return [name, null];
        return [name, name === "account" && value ? { name: nameOf(value) } : value];
      }),
    );
  });
});
