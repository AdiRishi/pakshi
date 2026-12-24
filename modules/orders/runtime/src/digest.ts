import * as Effect from "effect/Effect";

export const digest = (value: string) =>
  Effect.promise(async () => {
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
    return new Uint8Array(bytes).toHex();
  });
