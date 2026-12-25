import { Database } from "@repo/runtime";
import * as Effect from "effect/Effect";

const digest = (text: string) =>
  Effect.promise(async () => {
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return new Uint8Array(bytes);
  });

/**
 * Makes a name out of what something is for, in the form of a UUID. Asking twice for the same thing,
 * after a crash or from a restored backup, then is the same question. The first eight digits are
 * this site's own, because two sites can share an account.
 */
export const nameFor = Effect.fnUntraced(function* (...what: readonly (string | number)[]) {
  const { sql } = yield* Database;
  const [site] = yield* sql<{ tag: string }>`SELECT tag FROM payments_site`;
  const bytes = yield* digest(JSON.stringify(what));
  // The version and the variant of a UUID that somebody made up themselves.
  bytes.set([((bytes[2] ?? 0) & 0x0f) | 0x80, bytes[3] ?? 0, ((bytes[4] ?? 0) & 0x3f) | 0x80], 2);
  const hex = bytes.toHex();
  return [site?.tag, hex.slice(0, 4), hex.slice(4, 8), hex.slice(8, 12), hex.slice(12, 24)].join(
    "-",
  );
});

/** Whether a provider's name for something is one that this site gave. */
export const isOurs = Effect.fnUntraced(function* (name: string) {
  const { sql } = yield* Database;
  const [site] = yield* sql<{ tag: string }>`SELECT tag FROM payments_site`;
  return site !== undefined && name.startsWith(`${site.tag}-`);
});

/** For an address that nobody can guess. */
export const newSecret = () => crypto.getRandomValues(new Uint8Array(20)).toHex();
