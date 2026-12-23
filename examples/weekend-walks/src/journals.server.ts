import type { Client } from "pakshi";
import { z } from "zod";

import type config from "../pakshi.config.ts";
import { type WalkId, audioWalks } from "./audio-walks.ts";

type Journals = Client<typeof config>["data"]["journals"];

const stopList = z.string().transform((text, context) => {
  const stops = z.array(z.string()).safeParse(JSON.parse(text));
  if (stops.success) return stops.data;
  context.addIssue({ code: "custom", message: "Expected a JSON list of stops." });
  return z.NEVER;
});

/**
 * A listener can own several journals for one walk, because each purchase starts one.
 * The oldest holds their progress on every device.
 */
async function openJournal(journals: Journals, walk: WalkId) {
  const page = await journals.list({ where: { walk }, limit: 100 });
  return page?.items.toSorted((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1))[0];
}

function visitedIn(walk: WalkId, journal: Awaited<ReturnType<typeof openJournal>>) {
  if (!journal) return [];
  const saved = stopList.parse(journal.values.visitedStops);
  return audioWalks[walk].stops.map(({ id }) => id).filter((id) => saved.includes(id));
}

export async function readVisitedStops(journals: Journals, walk: WalkId) {
  return visitedIn(walk, await openJournal(journals, walk));
}

/** Returns every visited stop, or null when another device kept changing the journal. */
export async function markStop(
  journals: Journals,
  { walk, stop, visited }: { walk: WalkId; stop: string; visited: boolean },
) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const journal = await openJournal(journals, walk);
    if (!journal) {
      await journals.createIfAbsent(`walk:${walk}`, { walk, visitedStops: "[]" });
      continue;
    }
    const before = visitedIn(walk, journal);
    if (before.includes(stop) === visited) return before;
    const after = visited ? [...before, stop] : before.filter((id) => id !== stop);
    const { status } = await journals.update(journal.id, {
      ifVersion: journal.version,
      changes: { visitedStops: JSON.stringify(after) },
    });
    if (status === "saved") return readVisitedStops(journals, walk);
  }
  return null;
}
