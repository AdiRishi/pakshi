import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

/*
 * Node's functions answer at once, so all of this also works inside a transaction. `crypto.subtle`
 * gives promises, and `packages/definition` uses it where a command or a site needs the same.
 */

/** One SHA-256 for all parts together, in hexadecimal digits. */
export const hash = (...parts: readonly string[]) =>
  Effect.sync(() => createHash("sha256").update(JSON.stringify(parts)).digest("hex"));

/** Marks text, so that only whoever has the secret can make the same mark. It fits into an address. */
export const sign = (secret: Redacted.Redacted, text: string) =>
  createHmac("sha256", Redacted.value(secret)).update(text).digest("base64url");

/** Whether `sign` made this. How long it takes says nothing about the right one. */
export function isSignedBy(secret: Redacted.Redacted, signature: string, text: string) {
  const right = Buffer.from(sign(secret, text));
  const given = Buffer.from(signature);
  return right.length === given.length && timingSafeEqual(right, given);
}

/**
 * A key for one purpose, out of the one that a site has. What somebody signs with it means nothing
 * anywhere else.
 */
export const deriveKey = (
  whole: Redacted.Redacted,
  purpose: "analytics" | "files" | "jobs" | "limits" | "staff" | "visitors",
) => Redacted.make(sign(whole, `pakshi ${purpose}`));

const cipher = "aes-256-gcm";
/** The key is as long as it is, and the cipher wants 32 bytes. */
const keyOf = (secret: Redacted.Redacted) =>
  createHash("sha256").update(Redacted.value(secret)).digest();

/** Locks a text, so that only whoever has the secret can read it. */
export function lock(secret: Redacted.Redacted, text: string) {
  const start = randomBytes(12);
  const locking = createCipheriv(cipher, keyOf(secret), start);
  const locked = Buffer.concat([locking.update(text, "utf8"), locking.final()]);
  return [start, locking.getAuthTag(), locked].map((part) => part.toString("base64url")).join(".");
}

/** The text that `lock` was given, or `null` if somebody changed it or it was another secret. */
export function unlock(secret: Redacted.Redacted, locked: string) {
  const [start = "", mark = "", text = ""] = locked.split(".");
  try {
    const opening = createDecipheriv(cipher, keyOf(secret), Buffer.from(start, "base64url"));
    opening.setAuthTag(Buffer.from(mark, "base64url"));
    return opening.update(text, "base64url", "utf8") + opening.final("utf8");
  } catch {
    return null;
  }
}
