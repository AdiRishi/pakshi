import type { Json } from "@repo/definition/wire";

/**
 * A new value, or how to make it from the one that is there by then. Whoever changes a part of a
 * value gives the second, because somebody may have written in another part since: an upload can take
 * minutes, and "Undo" comes late.
 */
export type Change = Json | ((now: Json | undefined) => Json);

export const applyChange = (change: Change, now: Json | undefined): Json =>
  change instanceof Function ? change(now) : change;
