import * as Effect from "effect/Effect";

import { Signatures } from "../signatures.ts";
import { Browser } from "./browser.ts";

const cookie = "browser";
const halfYear = 180 * 86_400;

const claim = (userId: string, id: string) => `known browser ${userId} ${id}`;

/**
 * Who has signed in with this browser before, and a name for the browser. It opens nothing. It only
 * keeps this browser apart from strangers who guess the same person's password.
 */
export const readKnownBrowser = Effect.gen(function* () {
  const { readCookie } = yield* Browser;
  const { matches } = yield* Signatures;
  const [userId, id, signature] = readCookie(cookie)?.split(".") ?? [];
  if (!userId || !id || !signature) return null;
  const isOurs = yield* matches(claim(userId, id), decodeURIComponent(signature));
  return isOurs ? { userId, id } : null;
});

/** After somebody has signed in completely. */
export const rememberBrowser = Effect.fnUntraced(function* (userId: string) {
  const { setCookie } = yield* Browser;
  const { sign } = yield* Signatures;
  const known = yield* readKnownBrowser;
  const id = known?.userId === userId ? known.id : crypto.randomUUID();
  const signature = encodeURIComponent(yield* sign(claim(userId, id)));
  setCookie(cookie, `${userId}.${id}.${signature}`, halfYear);
});
