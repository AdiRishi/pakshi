import { StaffRefusal } from "@repo/staff-client";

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

interface Shop {
  readonly send: (entry: Filled) => Promise<void>;
  /** Whether an earlier try with this key arrived. */
  readonly wasRecorded: (entry: Filled) => Promise<boolean>;
}

export interface Saved {
  /** Whatever the shop has. These numbers must not be sent again. */
  readonly done: readonly string[];
  /** Those that somebody has to look at again. */
  readonly refused: readonly {
    readonly item: string;
    readonly message: string;
    readonly isRecorded: boolean;
  }[];
  /** Why it stopped before the end, such as a lost connection. What was left is still there to send. */
  readonly stopped?: Error;
}

/**
 * Saves one number after the other. One that a colleague has overtaken doesn't stop the others, and
 * after a lost answer the same key goes out again.
 */
export async function saveEntries(entries: readonly Filled[], shop: Shop): Promise<Saved> {
  const done: string[] = [];
  const refused: Saved["refused"][number][] = [];
  for (const entry of entries) {
    try {
      await shop.send(entry);
      done.push(entry.item);
    } catch (error) {
      if (!(error instanceof StaffRefusal) || error.code !== "condition")
        return { done, refused, stopped: Error.isError(error) ? error : new Error(String(error)) };
      refused.push({
        item: entry.item,
        message: error.message,
        isRecorded: await shop.wasRecorded(entry).catch(() => false),
      });
    }
  }
  return { done, refused };
}
