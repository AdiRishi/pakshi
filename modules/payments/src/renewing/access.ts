import { Access, type Period } from "@repo/access";
import * as Effect from "effect/Effect";

import type { EndedReason, Subscription } from "../books/rows.ts";

/** Only an account can have access, and a gift opens nothing. */
const reasonOf = ({ id, accountId, opens }: Subscription) =>
  accountId !== null && opens
    ? { reason: { accountId, kind: "subscription", id } as const, opens }
    : null;

export const giveAccess = Effect.fnUntraced(function* (one: Subscription, period: Period) {
  const given = reasonOf(one);
  return given ? yield* (yield* Access).give(given.reason, given.opens, period) : [];
});

export const changeAccess = Effect.fnUntraced(function* (one: Subscription, period: Period) {
  const given = reasonOf(one);
  return given ? yield* (yield* Access).change(given.reason, period) : [];
});

export const endAccess = Effect.fnUntraced(function* (one: Subscription, because: EndedReason) {
  const given = reasonOf(one);
  return given ? yield* (yield* Access).end(given.reason, because) : [];
});
