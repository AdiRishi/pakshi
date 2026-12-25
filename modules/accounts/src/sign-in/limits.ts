import { Limits, networkOf } from "@repo/module/runtime";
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

/** Whether one more sign-in with another service may start. */
export const mayGoElsewhere = Effect.fnUntraced(function* (address: string | null) {
  return yield* (yield* Limits).take([
    { name: ["sign-in", "elsewhere", networkOf(address)], most: 200, minutes: 60 },
  ]);
}, Effect.orDie);
