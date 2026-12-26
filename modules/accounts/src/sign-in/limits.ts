import { Limits, networkOf, type Limit } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

const day = 24 * 60;
/** How many wrong codes an address gets in a day, from everywhere. */
const guessesInDay = 30;

/** Counts one more, or says in how many minutes there can be one, and counts nothing. */
const takeAll = Effect.fnUntraced(function* (limits: readonly Limit[]) {
  const { take, minutesLeft } = yield* Limits;
  const minutes = yield* minutesLeft(limits);
  if (minutes !== null) return minutes;
  return (yield* take(limits)) ? null : yield* minutesLeft(limits);
}, Effect.orDie);

/** Where somebody asks from: a network, or a browser in which they have signed in before. */
interface From {
  readonly address: string | null;
  /** Its ID, if it is one of those. What others in the same network do then doesn't stop them. */
  readonly browser: string | null;
}

/** What one place can do in an hour, whatever the addresses are. */
const inHour = (
  what: "code" | "guess" | "late code",
  { address, browser }: From,
  most: number,
): Limit => {
  const place = browser === null ? ["network", networkOf(address)] : ["browser", browser];
  return { name: ["sign-in", what, ...place], most, minutes: 60 };
};

/** The limits of one place, for what somebody does with an address. */
const ofPlace = (ofAll: Limit, whose: string): readonly Limit[] => {
  const { name } = ofAll;
  return [
    ofAll,
    { name: [...name, whose], most: 5, minutes: 15 },
    { name: [...name, whose, "day"], most: 10, minutes: day },
  ];
};

/**
 * How many codes one place can ask for in an hour. A school, or thousands of people with one mobile
 * provider, can be behind one address. Whoever types 400 codes in an hour needs as many mailboxes, and
 * `openCode` keeps enough for those who have an account. Of the codes that nobody types, a network has
 * far fewer: see `mostOpenInNetwork`. One browser is at most a computer that a class shares.
 */
const codesInHour = ({ browser }: From) => (browser === null ? 400 : 40);

/**
 * The codes for an address that somebody asks for. Typing one gives nothing back here. Each part counts
 * one more, or says in how many minutes there can be one.
 */
export const codesFor = (email: string, from: From) => ({
  takeFromHere: takeAll(ofPlace(inHour("code", from, codesInHour(from)), email)),
  /** While only accounts get a code. Most of these send nothing, so they take none from the others. */
  takeLate: takeAll([inHour("late code", from, codesInHour(from))]),
  /**
   * Three networks together can use these up for the address of somebody else. For the rest of the day
   * its owner then gets no code on a new phone in a network where they have never signed in. A passkey,
   * Google and any browser or network that they have used before still let them in.
   */
  takeFromAll: takeAll([{ name: ["sign-in", "email", email], most: 30, minutes: day }]),
  /** What such a browser or network gets after that, all of them together. */
  takeFromKnown: takeAll([{ name: ["sign-in", "email", email, "known"], most: 20, minutes: day }]),
});

/**
 * One code for an account while a site keeps the last ones for accounts. Only the job counts it, because
 * a page that did would tell who has an account. A stranger can't use up the third one, which is for a
 * browser or a network where its owner has signed in before.
 *
 * Somebody with hundreds of accounts from the day before can still use up all codes of the site. A
 * passkey, Google and a session that is there work then too.
 */
export const takeOfAccount = (
  email: string,
  { isKnownHere }: { readonly isKnownHere: boolean },
) => {
  const name = ["sign-in", "of account", email];
  return takeAll([
    ...(isKnownHere ? [] : [{ name: [...name, "elsewhere"], most: 2, minutes: day }]),
    { name, most: 3, minutes: day },
  ]);
};

/**
 * One guess at a code. With 30 guesses in a day from everywhere, and ten more from each place where its
 * owner has signed in, a stranger gets into one account after thousands of years on average. The limit
 * for one place over all addresses is for whoever tries a few with each of many.
 */
export const guessing = (whose: string, from: From) => {
  const fromHere = ofPlace(inHour("guess", from, 50), whose);
  const fromAll: readonly Limit[] = [
    { name: ["sign-in", "guess", whose], most: guessesInDay, minutes: day },
  ];
  return {
    /** They count before anybody knows whether the code is right, so many at once don't help. */
    takeFromHere: takeAll(fromHere),
    takeFromAll: takeAll(fromAll),
    /** Only what is wrong should count, and only what was counted can be given back. */
    wasRight: ({ countedForAll }: { readonly countedForAll: boolean }) =>
      Effect.orDie(
        Effect.flatMap(Limits, ({ giveBack }) =>
          giveBack([...fromHere, ...(countedForAll ? fromAll : [])]),
        ),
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
