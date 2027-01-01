import type { Outcome } from "@repo/staff-client";

/** What somebody writes down about several items at once. */
export const works = ["count", "received", "damaged", "lost", "sold", "warnings"] as const;
export type Work = (typeof works)[number];
export type Shelved = Exclude<Work, "warnings">;

/** One number that somebody typed. It keeps what they saw, whatever others do meanwhile. */
export interface Entry {
  readonly units: number | null;
  /** The revision of the shelf that they counted. */
  readonly revision: number;
  /** Names it until the shop has answered, so that trying again never adds it twice. */
  readonly once: string;
}
/** By the ID of the item. */
export type Entries = Readonly<Record<string, Entry>>;

export const typeEntry = (
  before: Entry | undefined,
  units: number | null,
  revision: number,
): Entry => ({ once: crypto.randomUUID(), revision, ...before, units });

/** An empty field says nothing. A count of zero does, and receiving none doesn't. */
export const filledIn = (work: Shelved, entries: Entries) =>
  Object.entries(entries).flatMap(([item, { units, ...entry }]) =>
    units === null || (work !== "count" && units === 0) ? [] : [{ item, units, ...entry }],
  );
export type Filled = ReturnType<typeof filledIn>[number];

export interface Saved {
  /** Whatever the shop has. These numbers must not be sent again. */
  readonly done: readonly string[];
  /** Those that somebody has to look at again. */
  readonly refused: readonly {
    readonly item: string;
    readonly message: string;
    /** An earlier number for this item was saved after all, and this one wasn't. */
    readonly isRecorded: boolean;
    /** An earlier number may be saved, and the shop couldn't tell. */
    readonly isUnsure: boolean;
  }[];
  /** Why it stopped before the end, such as a lost connection. What was left is still there to send. */
  readonly stopped?: Error;
}

/**
 * Saves one number after the other. One that a colleague has overtaken doesn't stop the others, and
 * after a lost answer the same key goes out again. The shop then says itself what it has saved.
 */
export async function saveEntries(
  entries: readonly Filled[],
  send: (entry: Filled) => Promise<Outcome<unknown, void>>,
): Promise<Saved> {
  const done: string[] = [];
  const refused: Saved["refused"][number][] = [];
  for (const entry of entries) {
    const { item } = entry;
    const outcome = await send(entry);
    if (outcome.status === "saved") {
      done.push(item);
      continue;
    }
    if (outcome.status === "unanswered") return { done, refused, stopped: outcome.error };
    if (outcome.status === "busy")
      return { done, refused, stopped: new Error("An earlier try is still on its way.") };
    const { refusal } = outcome;
    const isRecorded = outcome.status === "saved_earlier";
    if (!isRecorded && refusal.code !== "condition") return { done, refused, stopped: refusal };
    refused.push({
      item,
      message: refusal.message,
      isRecorded,
      isUnsure: outcome.status === "refused" && outcome.isUnsure,
    });
  }
  return { done, refused };
}
