import * as z from "zod/mini";

import type { Call } from "../api.ts";

const manyCalls = [
  "records.change",
  "records.delete",
  "records.bring_back",
  "records.run_action",
  "content.publish",
  "content.unpublish",
  "content.delete",
  "content.run_action",
] as const satisfies readonly Call[];
export type ManyCall = (typeof manyCalls)[number];

/** A piece of work as this browser remembers it. The Runtime knows what was chosen. */
const Kept = z.object({
  id: z.string(),
  call: z.enum(manyCalls),
  /** What somebody pressed. */
  label: z.string(),
  /** The list that they chose in, such as "Bookings". */
  list: z.string(),
  area: z.enum(["records", "forms", "content"]),
  collection: z.string(),
  count: z.number(),
  done: z.number(),
  /** All of it is done, and nobody has read yet which ones stayed as they were. */
  isOver: z.boolean(),
});
export type Kept = z.infer<typeof Kept>;

const keyOf = (staffId: string) => `pakshi.many.${staffId}`;

/** What this person began in this browser and nobody has put away. */
export function readKept(staffId: string): readonly Kept[] {
  const stored = localStorage.getItem(keyOf(staffId));
  const read = stored === null ? undefined : z.safeParse(z.array(Kept), JSON.parse(stored));
  return read?.data ?? [];
}

const write = (staffId: string, all: readonly Kept[]) =>
  all.length
    ? localStorage.setItem(keyOf(staffId), JSON.stringify(all))
    : localStorage.removeItem(keyOf(staffId));

export const keep = (staffId: string, one: Kept) => write(staffId, [...readKept(staffId), one]);

/** Changes nothing if it was put away meanwhile, such as when they signed out. */
export const changeKept = (staffId: string, id: string, change: Partial<Kept>) =>
  write(
    staffId,
    readKept(staffId).map((one) => (one.id === id ? { ...one, ...change } : one)),
  );

export const putAway = (staffId: string, id: string) =>
  write(
    staffId,
    readKept(staffId).filter((one) => one.id !== id),
  );

export const putAllAway = (staffId: string) => write(staffId, []);
