import { Call, Database, isOneOf, networkOf, rowsOf, sign } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Auth } from "./auth.ts";

/** Somebody who hasn't signed in from a place for so long is new there. */
export const placeLasts = 400 * 86_400_000;

/**
 * The browser and the network of whoever asks, for one account. Only a mark of each is kept, and another
 * one for each account, so that nobody learns from it where somebody lives or who lives together.
 */
const placesOf = Effect.fnUntraced(function* (accountId: string, browser: string | null) {
  const { visitor } = yield* Call;
  const { key } = yield* Auth;
  const markOf = (kind: "browser" | "network", value: string) =>
    sign(key, JSON.stringify(["place", accountId, kind, value]));
  return {
    browser: browser === null ? null : markOf("browser", browser),
    network: visitor?.address ? markOf("network", networkOf(visitor.address)) : null,
  };
});
const marksIn = ({ browser, network }: Effect.Success<ReturnType<typeof placesOf>>) =>
  [browser, network].filter((mark) => mark !== null);

/** For somebody who has just signed in, in a browser that keeps this ID from now on. */
export const rememberPlaces = Effect.fnUntraced(function* (accountId: string, browser: string) {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  for (const place of marksIn(yield* placesOf(accountId, browser)))
    yield* sql`INSERT INTO accounts_places (account_id, place, last_at)
      VALUES (${accountId}, ${place}, ${now})
      ON CONFLICT DO UPDATE SET last_at = excluded.last_at`;
});

const readPlaces = rowsOf(Schema.Struct({ place: Schema.String }));

/**
 * Whether somebody has signed in here before, in this browser or in this network. It asks also for an
 * address that nobody has, so that the answer takes as long.
 */
export const isKnownHere = Effect.fnUntraced(function* (accountId: string | null) {
  const { sql } = yield* Database;
  const { visitor } = yield* Call;
  const places = yield* placesOf(accountId ?? "", visitor?.guest ?? null);
  const after = (yield* Clock.currentTimeMillis) - placeLasts;
  const found = yield* readPlaces(sql`SELECT place FROM accounts_places
    WHERE account_id = ${accountId} AND ${isOneOf(sql, "place", marksIn(places))}
      AND last_at > ${after}`);
  return {
    here: found.length > 0,
    /** Nobody else has this one, and a network is everybody's who is in it. */
    inBrowser: found.some(({ place }) => place === places.browser),
  };
});
