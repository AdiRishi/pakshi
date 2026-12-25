import * as Effect from "effect/Effect";

/** A short name for a text, the same each time. Vectorize takes IDs of up to 64 bytes. */
export const digest = (text: string) =>
  Effect.promise(async () => {
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return new Uint8Array(bytes).toHex().slice(0, 40);
  });
