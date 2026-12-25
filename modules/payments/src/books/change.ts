import type { Statement } from "effect/sql/Statement";

/**
 * A part of a batch. `checks` stop it if something that it was worked out from has changed. All of
 * them run before the batch writes anything, because its own writes would change it themselves.
 */
export interface Change {
  readonly checks: readonly Statement<object>[];
  readonly writes: readonly Statement<object>[];
}
type Part = Change | Statement<object> | readonly Part[] | false | null;

/** Joins parts into one change that writes them in this order. A statement by itself is a write. */
export function together(...parts: readonly Part[]): Change {
  const all = parts.map((part): Change => {
    if (!part) return { checks: [], writes: [] };
    if ("checks" in part) return part;
    return "length" in part ? together(...part) : { checks: [], writes: [part] };
  });
  return {
    checks: all.flatMap(({ checks }) => checks),
    writes: all.flatMap(({ writes }) => writes),
  };
}
