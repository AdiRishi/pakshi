import { Limits, networkOf, type Limit } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

const day = 24 * 60;
/** How many wrong codes an address gets in a day, from everywhere. */
export const guessesInDay = 30;

/**
 * Counts one more for each limit, or for none of them if one is reached. Then it says how many minutes
 * that one lasts. So they stand here with the longest first.
 */
const takeAll = Effect.fnUntraced(function* (limits: readonly Limit[]) {
  const { take, giveBack } = yield* Limits;
  for (const [place, limit] of limits.entries())
    if (!(yield* take([limit]))) {
      yield* giveBack(limits.slice(0, place + 1));
      return limit.minutes;
    }
  return null;
}, Effect.orDie);

/**
 * Counts one more code for an address, or says for how many minutes there is none. The limits for one
 * network are the smallest, so one place can neither fill the mailbox of somebody else nor keep them
 * out. Three networks together can: they use up the 30 codes that an address gets in a day, and then
 * its owner gets none until the next one either. Without that limit, many networks could fill the
 * mailbox.
 */
export const takeEmail = (email: string, address: string | null) => {
  const network = networkOf(address);
  return takeAll([
    { name: ["sign-in", "network", network, email, "day"], most: 10, minutes: day },
    { name: ["sign-in", "email", email], most: 30, minutes: day },
    // A whole school can be behind one address.
    { name: ["sign-in", "network", network], most: 100, minutes: 60 },
    { name: ["sign-in", "network", network, email], most: 5, minutes: 15 },
  ]);
};

/**
 * One guess at a code. As with the emails, it takes three networks to keep somebody out for a day. With
 * 30 guesses in a day, somebody needs about 9,000 years for all codes of eight digits. The limit for
 * one network over all addresses is for whoever tries a few with each of many.
 */
export const guessing = (email: string, address: string | null) => {
  const network = networkOf(address);
  const limits: readonly Limit[] = [
    { name: ["sign-in", "guess", network, email, "day"], most: 10, minutes: day },
    { name: ["sign-in", "guess", email], most: guessesInDay, minutes: day },
    { name: ["sign-in", "guess", network], most: 50, minutes: 60 },
    { name: ["sign-in", "guess", network, email], most: 5, minutes: 15 },
  ];
  return {
    /** It counts before anybody knows whether the code is right, so many at once don't help. */
    take: takeAll(limits),
    /** Only what is wrong should count. */
    wasRight: Effect.orDie(Effect.flatMap(Limits, ({ giveBack }) => giveBack(limits))),
  };
};

/** Whether one more sign-in with another service may start. */
export const mayGoElsewhere = Effect.fnUntraced(function* (address: string | null) {
  return yield* (yield* Limits).take([
    { name: ["sign-in", "elsewhere", networkOf(address)], most: 200, minutes: 60 },
  ]);
}, Effect.orDie);
