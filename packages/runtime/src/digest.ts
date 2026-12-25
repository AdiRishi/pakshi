import type { Json } from "@repo/definition";
import * as Effect from "effect/Effect";

/** The SHA-256 hash of a value, for what must be the same again or must not be readable. */
export const digest = (value: Json) =>
  Effect.promise(async () => {
    const bytes = new TextEncoder().encode(JSON.stringify(value));
    return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)).toHex();
  });
