import { Call, Database, isOneOf, networkOf, sign } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Auth } from "./auth.ts";

/** Somebody who hasn't signed in from a place for so long is new there. */
export const placeLasts = 400 * 86_400_000;

/**
 * The browser and the network of whoever asks. Only a mark of each is kept, so that neither staff nor a
 * backup learn from it where somebody lives.
 */
const placesOf = Effect.fnUntraced(function* (browser: string | null) {
  const { visitor } = yield* Call;
  const { key } = yield* Auth;
  const markOf = (kind: "browser" | "network", value: string) =>
    sign(key, JSON.stringify(["place", kind, value]));
  return [
    ...(browser === null ? [] : [markOf("browser", browser)]),
    ...(visitor?.address ? [markOf("network", networkOf(visitor.address))] : []),
  ];
});

/** For somebody who has just signed in, in a browser that keeps this ID from now on. */
export const rememberPlaces = Effect.fnUntraced(function* (accountId: string, browser: string) {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  for (const place of yield* placesOf(browser))
    yield* sql`INSERT INTO accounts_places (account_id, place, last_at)
      VALUES (${accountId}, ${place}, ${now})
      ON CONFLICT DO UPDATE SET last_at = excluded.last_at`;
});

/** Whether somebody with this address has signed in here before, in this browser or in this network. */
export const isKnownHere = Effect.fnUntraced(function* (email: string) {
  const { sql } = yield* Database;
  const { visitor } = yield* Call;
  const places = yield* placesOf(visitor?.guest ?? null);
  const after = (yield* Clock.currentTimeMillis) - placeLasts;
  const [found] = yield* sql`SELECT 1 FROM accounts_places
    JOIN accounts ON accounts.id = accounts_places.account_id
    WHERE accounts.email = ${email} AND ${isOneOf(sql, "place", places)} AND last_at > ${after}`;
  return found !== undefined;
});
