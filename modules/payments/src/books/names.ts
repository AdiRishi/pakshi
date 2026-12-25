import { Database, hash } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

/**
 * Makes a name out of what something is for, in the form of a UUID. Asking twice for the same thing,
 * after a crash or from a restored backup, then is the same question. The first eight digits are
 * this site's own, because two sites can share an account.
 */
export const nameFor = Effect.fnUntraced(function* (...what: readonly (string | number)[]) {
  const { sql } = yield* Database;
  const [site] = yield* sql<{ tag: string }>`SELECT tag FROM payments_site`;
  const hex = yield* hash(...what.map(String));
  // The eights say that this is a UUID which somebody made up themselves.
  return [
    site?.tag,
    hex.slice(0, 4),
    `8${hex.slice(4, 7)}`,
    `8${hex.slice(7, 10)}`,
    hex.slice(10, 22),
  ].join("-");
});

/** Whether a provider's name for something is one that this site gave. */
export const isOurs = Effect.fnUntraced(function* (name: string) {
  const { sql } = yield* Database;
  const [site] = yield* sql<{ tag: string }>`SELECT tag FROM payments_site`;
  return site !== undefined && name.startsWith(`${site.tag}-`);
});
