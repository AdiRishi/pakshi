import assert from "node:assert/strict";
import { test } from "node:test";

import type { RecordOf } from "pakshi";

import type { journals } from "../src/collections/journals.ts";
import { markStop, readVisitedStops, startJournal } from "../src/journals.server.ts";

type Journals = Parameters<typeof markStop>[0];
type Journal = RecordOf<typeof journals.fields>;

/** Stands in for the site's records, and lets another device save first. */
class MemoryJournals implements Journals {
  readonly #saved = new Map<string, Journal>();
  beforeUpdate: (() => ReturnType<typeof markStop>) | undefined;

  async createIfAbsent(...[key, values]: Parameters<Journals["createIfAbsent"]>) {
    const known = this.#saved.get(key);
    if (known) return { status: "saved", record: known, created: false } as const;
    const { listener, walk, visitedStops = [] } = values;
    const now = new Date(0);
    const record = {
      id: key,
      version: "1",
      createdAt: now,
      updatedAt: now,
      listener,
      walk,
      visitedStops,
    };
    this.#saved.set(key, record);
    return { status: "saved", record, created: true } as const;
  }

  async list({ where }: Parameters<Journals["list"]>[0] = {}) {
    const items = [...this.#saved.values()].filter(
      ({ listener, walk }) => listener === where?.listener && walk === where.walk,
    );
    return { items, nextCursor: null };
  }

  async update(...[id, { ifVersion, changes }]: Parameters<Journals["update"]>) {
    const interrupt = this.beforeUpdate;
    this.beforeUpdate = undefined;
    await interrupt?.();
    const found = this.#saved.get(id);
    if (!found) return { status: "missing" } as const;
    if (found.version !== ifVersion) return { status: "conflict" } as const;
    const record = {
      ...found,
      version: String(Number(found.version) + 1),
      visitedStops: changes.visitedStops ?? [],
    };
    this.#saved.set(id, record);
    return { status: "saved", record } as const;
  }
}

const harbour = { listener: "mara", walk: "harbour-loop", visited: true } as const;

await test("a repeated purchase keeps the stops already visited", async () => {
  const journals = new MemoryJournals();
  await startJournal(journals, "mara", "harbour-loop");
  await markStop(journals, { ...harbour, stop: "ferry-steps" });
  await startJournal(journals, "mara", "harbour-loop");
  await markStop(journals, { ...harbour, stop: "fish-market" });

  assert.deepEqual(await readVisitedStops(journals, "mara", "harbour-loop"), [
    "ferry-steps",
    "fish-market",
  ]);
});

await test("two phones that tick stops at the same moment both keep their stop", async () => {
  const journals = new MemoryJournals();
  await startJournal(journals, "mara", "harbour-loop");
  journals.beforeUpdate = () => markStop(journals, { ...harbour, stop: "fish-market" });

  const visited = await markStop(journals, { ...harbour, stop: "ferry-steps" });

  assert.deepEqual(visited, ["ferry-steps", "fish-market"]);
});

await test("a stop can be unticked without touching another walk or listener", async () => {
  const journals = new MemoryJournals();
  await markStop(journals, { ...harbour, stop: "ferry-steps" });
  await markStop(journals, { ...harbour, listener: "jean", stop: "ferry-steps" });
  await markStop(journals, { ...harbour, walk: "salt-marsh", stop: "tide-pool" });

  await markStop(journals, { ...harbour, stop: "ferry-steps", visited: false });

  assert.deepEqual(await readVisitedStops(journals, "mara", "harbour-loop"), []);
  assert.deepEqual(await readVisitedStops(journals, "jean", "harbour-loop"), ["ferry-steps"]);
  assert.deepEqual(await readVisitedStops(journals, "mara", "salt-marsh"), ["tide-pool"]);
});
