import { Limits, networkOf, type Limit } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

const day = 24 * 60;
/** How many wrong codes an address gets in a day, from everywhere. */
export const guessesInDay = 30;

/** Counts one more, or says in how many minutes there can be one, and counts nothing. */
const takeAll = Effect.fnUntraced(function* (limits: readonly Limit[]) {
  const { take, minutesLeft } = yield* Limits;
  const minutes = yield* minutesLeft(limits);
  if (minutes !== null) return minutes;
  return (yield* take(limits)) ? null : yield* minutesLeft(limits);
}, Effect.orDie);

/**
 * Codes that somebody asked for and nobody has typed, on the whole site. A school of 300 that signs in on
 * its first morning uses its codes, so they count for some minutes only. A stranger who asks for codes to
 * the addresses of others never does.
 */
export const unusedCodes: readonly Limit[] = [
  { name: ["sign-in", "unused", "hour"], most: 300, minutes: 60 },
  { name: ["sign-in", "unused", "day"], most: 1_000, minutes: day },
];

/**
 * The codes for an address that somebody asks for. The limits for one network are the smallest, so one
 * place can't fill the mailbox of somebody else. Each part counts one more, or says in how many minutes
 * there can be one.
 */
export const codesFor = (email: string, address: string | null) => {
  const network = networkOf(address);
  const fromHere: readonly Limit[] = [
    // A whole school can be behind one address.
    { name: ["sign-in", "network", network], most: 100, minutes: 60 },
    { name: ["sign-in", "network", network, email], most: 5, minutes: 15 },
    { name: ["sign-in", "network", network, email, "day"], most: 10, minutes: day },
  ];
  const fromAll: readonly Limit[] = [{ name: ["sign-in", "email", email], most: 30, minutes: day }];
  return {
    takeFromHere: takeAll(fromHere),
    /** Three networks together can use these up, for somebody else's address. */
    takeFromAll: takeAll(fromAll),
    takeUnused: takeAll(unusedCodes),
    /** Somebody has typed one of them, so it doesn't count any more. */
    wasUsed: Effect.orDie(
      Effect.flatMap(Limits, ({ giveBack }) => giveBack([...fromHere, ...fromAll, ...unusedCodes])),
    ),
  };
};

/**
 * One guess at a code. With 30 guesses in a day from everywhere, a stranger gets into one account after
 * 9,000 years on average. The limit for one network over all addresses is for whoever tries a few with
 * each of many.
 */
export const guessing = (whose: string, address: string | null) => {
  const network = networkOf(address);
  const fromHere: readonly Limit[] = [
    { name: ["sign-in", "guess", network], most: 50, minutes: 60 },
    { name: ["sign-in", "guess", network, whose], most: 5, minutes: 15 },
    { name: ["sign-in", "guess", network, whose, "day"], most: 10, minutes: day },
  ];
  const fromAll: readonly Limit[] = [
    { name: ["sign-in", "guess", whose], most: guessesInDay, minutes: day },
  ];
  return {
    /** They count before anybody knows whether the code is right, so many at once don't help. */
    takeFromHere: takeAll(fromHere),
    takeFromAll: takeAll(fromAll),
    /** Only what is wrong should count. */
    wasRight: Effect.orDie(
      Effect.flatMap(Limits, ({ giveBack }) => giveBack([...fromHere, ...fromAll])),
    ),
  };
};

/**
 * Whether a browser may begin with a passkey once more. The sign-in page of a site does it each time that
 * it opens, so that the browser can offer one in the field for the address.
 */
export const mayUsePasskey = Effect.fnUntraced(function* (address: string | null) {
  return yield* (yield* Limits).take([
    { name: ["sign-in", "passkey", networkOf(address)], most: 600, minutes: 60 },
  ]);
}, Effect.orDie);

/** How often somebody may add one in a day. Whoever deletes and adds them in turn also sends emails. */
export const newPasskeys = (accountId: string) => {
  const limits = [{ name: ["sign-in", "new passkey", accountId], most: 20, minutes: day }];
  return {
    /** In how many minutes there can be one, or `null`. It counts nothing. */
    minutesLeft: Effect.orDie(Effect.flatMap(Limits, (all) => all.minutesLeft(limits))),
    /** Counts one more, or says the same. */
    take: takeAll(limits),
  };
};

/** Whether one more sign-in with another service may start. */
export const mayGoElsewhere = Effect.fnUntraced(function* (address: string | null) {
  return yield* (yield* Limits).take([
    { name: ["sign-in", "elsewhere", networkOf(address)], most: 200, minutes: 60 },
  ]);
}, Effect.orDie);
