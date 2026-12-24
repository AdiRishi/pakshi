import type { Records } from "pakshi";

import { type WalkId, audioWalks } from "./audio-walks.ts";
import type { journals } from "./collections/journals.ts";

type Journals = Pick<Records<typeof journals>, "createIfAbsent" | "list" | "update">;

/** Safe to repeat. A second purchase of the same walk keeps the listener's progress. */
export async function startJournal(records: Journals, listener: string, walk: WalkId) {
  const result = await records.createIfAbsent(`${listener}:${walk}`, {
    listener,
    walk,
    visitedStops: [],
  });
  if (result.status !== "saved") throw new Error("Could not start the listening journal.");
  return result.record;
}

function visitedIn(walk: WalkId, saved: readonly string[] = []) {
  return audioWalks[walk].stops.map(({ id }) => id).filter((id) => saved.includes(id));
}

export async function readVisitedStops(records: Journals, listener: string, walk: WalkId) {
  const { items } = await records.list({ where: { listener, walk }, limit: 1 });
  return visitedIn(walk, items[0]?.visitedStops);
}

interface Visit {
  listener: string;
  walk: WalkId;
  stop: string;
  visited: boolean;
}

/** Returns every visited stop, or null when another device kept changing the journal. */
export async function markStop(records: Journals, { listener, walk, stop, visited }: Visit) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const journal = await startJournal(records, listener, walk);
    const before = visitedIn(walk, journal.visitedStops);
    if (before.includes(stop) === visited) return before;
    const after = visited ? [...before, stop] : before.filter((id) => id !== stop);
    const result = await records.update(journal.id, {
      ifVersion: journal.version,
      changes: { visitedStops: after },
    });
    if (result.status === "saved") return visitedIn(walk, result.record.visitedStops);
  }
  return null;
}
