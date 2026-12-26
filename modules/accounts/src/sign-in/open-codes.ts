import { Call, CodesADay, Database, Limits, networkOf, rowsOf, sign } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Auth } from "./auth.ts";

const minute = 60_000;
const day = 24 * 60;

/**
 * How many codes of a site can wait to be typed. A school that signs in on its first morning types its
 * codes, so each waits for some minutes only. A stranger who asks for codes to the addresses of others
 * never does.
 */
export const mostOpen = [
  { codes: 300, minutes: 60 },
  { codes: 1_000, minutes: day },
] as const;

/** How many of them one network can have in an hour, so that it takes three to use up those of the site. */
const mostOpenInNetwork = { codes: 100, minutes: 60 };

/**
 * A stranger can own a domain with any number of addresses, and type every code. So where the host sends
 * only so many in a day, a quarter is for people who had an account before.
 */
export const allOf = Effect.map(CodesADay, ({ most }) =>
  most === null
    ? []
    : [{ name: ["sign-in", "all"], most: Math.floor((most * 3) / 4), minutes: day }],
);

const readTime = rowsOf(Schema.Struct({ askedAt: Schema.Int }));

/** Counts one more for the host. `false` if only accounts from before today get one. */
export const takeOfHost = Effect.gen(function* () {
  return yield* (yield* Limits).take(yield* allOf);
}).pipe(Effect.orDie);

/** In how many minutes there can be one more, of the site or of one network. `null` if there can be now. */
export const minutesUntilOpen = Effect.fnUntraced(function* (
  { codes, minutes }: { readonly codes: number; readonly minutes: number },
  network: string | null = null,
) {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const [first] = yield* readTime(sql`SELECT asked_at AS askedAt FROM accounts_open_codes
    WHERE asked_at > ${now - minutes * minute} AND ${network === null ? sql`1` : sql`network = ${network}`}
    ORDER BY asked_at DESC LIMIT 1 OFFSET ${codes - 1}`);
  return first ? Math.ceil((first.askedAt + minutes * minute - now) / minute) : null;
});

const markOf = Effect.fnUntraced(function* (email: string, browser: string) {
  return sign((yield* Auth).key, JSON.stringify(["open code", email, browser]));
});

const networkMark = Effect.gen(function* () {
  const { visitor } = yield* Call;
  return sign(
    (yield* Auth).key,
    JSON.stringify(["open code in", networkOf(visitor?.address ?? null)]),
  );
});

/** In how many minutes this network can ask for one more, or `null`. Whoever types theirs makes room. */
export const minutesUntilNetwork = Effect.gen(function* () {
  return yield* minutesUntilOpen(mostOpenInNetwork, yield* networkMark);
}).pipe(Effect.orDie);

/**
 * For whom there are no codes now, and until when. It is the same for every address, and counts nothing,
 * so somebody who gets no code uses up none. What strangers leave open doesn't stop somebody in a
 * browser where they have signed in.
 */
export const findClosed = Effect.fnUntraced(function* ({
  inBrowser,
}: {
  readonly inBrowser: boolean;
}) {
  const ofHost = yield* (yield* Limits).minutesLeft(yield* allOf);
  if (ofHost !== null) return { notFor: "new accounts", minutes: ofHost } as const;
  if (inBrowser) return null;
  for (const limit of mostOpen.toReversed()) {
    const minutes = yield* minutesUntilOpen(limit);
    if (minutes !== null) return { notFor: "strangers", minutes } as const;
  }
  return null;
}, Effect.orDie);

/** Counts one more code that this browser asks for. If somebody else just got the last, it says so. */
export const openCode = Effect.fnUntraced(function* (email: string, browser: string) {
  if (!(yield* takeOfHost)) return yield* findClosed({ inBrowser: true });
  const { sql, transaction } = yield* Database;
  const mark = yield* markOf(email, browser);
  const network = yield* networkMark;
  const now = yield* Clock.currentTimeMillis;
  yield* transaction(
    Effect.gen(function* () {
      yield* sql`DELETE FROM accounts_open_codes WHERE asked_at <= ${now - day * minute}`;
      yield* sql`INSERT INTO accounts_open_codes (id, mark, network, asked_at)
        VALUES (${crypto.randomUUID()}, ${mark}, ${network}, ${now})`;
    }),
  );
  return null;
}, Effect.orDie);

/**
 * Somebody has typed a code. Only what this browser asked for no longer waits. If it freed one that a
 * stranger asked for, the stranger would see from the count that the address has an account.
 */
export const closeCodes = Effect.fnUntraced(function* (email: string) {
  const { visitor } = yield* Call;
  if (!visitor?.guest) return;
  const { sql } = yield* Database;
  yield* sql`DELETE FROM accounts_open_codes
    WHERE mark = ${yield* markOf(email, visitor.guest)}`;
}, Effect.orDie);
