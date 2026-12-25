import * as Effect from "effect/Effect";

/** A value that nobody can guess, for a cookie. */
export const newSecret = () => crypto.getRandomValues(new Uint8Array(32)).toHex();

/** What the database keeps of a secret. */
export const hash = (...parts: readonly string[]) =>
  Effect.promise(async () => {
    const bytes = new TextEncoder().encode(JSON.stringify(parts));
    return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)).toHex();
  });
