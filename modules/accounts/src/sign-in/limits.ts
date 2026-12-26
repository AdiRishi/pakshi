import { Limits, networkOf, type Limit } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

const day = 24 * 60;

/**
 * Whether one more code may go to an address. The limits for one network are the smallest, so one
 * place can neither fill the mailbox of somebody else nor keep them out. Three networks together
 * can: they use up the 30 codes that an address gets in a day, and then its owner gets none until
 * the next one either. Without that limit, many networks could fill the mailbox.
 */
export const mayEmail = Effect.fnUntraced(function* (email: string, address: string | null) {
  const network = networkOf(address);
  return yield* (yield* Limits).take([
    // A whole school can be behind one address.
    { name: ["sign-in", "network", network], most: 100, minutes: 60 },
    { name: ["sign-in", "network", network, email], most: 5, minutes: 15 },
    { name: ["sign-in", "network", network, email, "day"], most: 10, minutes: day },
    { name: ["sign-in", "email", email], most: 30, minutes: day },
  ]);
}, Effect.orDie);

/**
 * One guess at a code. Five wrong ones from one network are fewer than Better Auth allows for a code,
 * so a stranger who guesses doesn't use up those of the owner. With 30 for an address in a day,
 * somebody needs about 90 years for one of six digits.
 */
export const guessing = (email: string, address: string | null) => {
  const limits: readonly Limit[] = [
    { name: ["sign-in", "guess", networkOf(address), email], most: 5, minutes: 15 },
    { name: ["sign-in", "guess", email], most: 30, minutes: day },
  ];
  return {
    /** It counts before anybody knows whether the code is right, so many at once don't help. */
    isAllowed: Effect.orDie(Effect.flatMap(Limits, ({ take }) => take(limits))),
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
