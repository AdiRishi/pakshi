import assert from "node:assert/strict";
import { test } from "node:test";

import { data } from "pakshi";

import { markStop, readVisitedStops } from "../src/journals.server.ts";

type Binding = Parameters<typeof collections.client>[0];
type SavedRecord = NonNullable<Awaited<ReturnType<Binding["recordGet"]>>>;

const collections = data({
  collections: {
    journals: {
      label: "Walk journals",
      fields: { walk: "text", visitedStops: { type: "text", editable: true } },
    },
  },
});

/** Stands in for the Runtime's private records, with one signed-in listener. */
class Records implements Binding {
  readonly #saved = new Map<string, SavedRecord>();
  #clock = 0;
  beforeUpdate: (() => ReturnType<typeof markStop>) | undefined;

  async recordCreate(
    ...[collection, key, values]: Parameters<Binding["recordCreate"]>
  ): ReturnType<Binding["recordCreate"]> {
    return this.recordCreateIfAbsent(collection, key, values);
  }

  async recordCreateIfAbsent(
    ...[, key, values]: Parameters<Binding["recordCreateIfAbsent"]>
  ): ReturnType<Binding["recordCreateIfAbsent"]> {
    const createdAt = ++this.#clock;
    const record = this.#saved.get(key) ?? {
      id: key,
      version: "1",
      owner: "mara",
      createdAt,
      values,
    };
    this.#saved.set(key, record);
    return { status: "saved", record };
  }

  async recordGet(...[, id]: Parameters<Binding["recordGet"]>): ReturnType<Binding["recordGet"]> {
    return this.#saved.get(id) ?? null;
  }

  async recordUpdate(
    ...[, id, ifVersion, changes]: Parameters<Binding["recordUpdate"]>
  ): ReturnType<Binding["recordUpdate"]> {
    const interrupt = this.beforeUpdate;
    this.beforeUpdate = undefined;
    await interrupt?.();
    const found = this.#saved.get(id);
    if (!found) return { status: "missing" };
    if (found.version !== ifVersion) return { status: "conflict" };
    const values = { ...found.values, visitedStops: String(changes.visitedStops) };
    const record = { ...found, version: String(Number(found.version) + 1), values };
    this.#saved.set(id, record);
    return { status: "saved", record };
  }

  async recordList(
    ...[, query]: Parameters<Binding["recordList"]>
  ): ReturnType<Binding["recordList"]> {
    const walk = query instanceof Object ? query.where?.walk : undefined;
    const items = [...this.#saved.values()].filter(({ values }) => values.walk === walk);
    return { items: items.toReversed(), nextCursor: null };
  }
}

function listener() {
  const records = new Records();
  return { records, journals: collections.client(records).journals };
}

await test("a journal that arrives late does not hide stops already visited", async () => {
  const { journals } = listener();
  await markStop(journals, { walk: "harbour-loop", stop: "ferry-steps", visited: true });

  await journals.createIfAbsent("checkout-1", { walk: "harbour-loop", visitedStops: "[]" });
  await markStop(journals, { walk: "harbour-loop", stop: "fish-market", visited: true });

  assert.deepEqual(await readVisitedStops(journals, "harbour-loop"), [
    "ferry-steps",
    "fish-market",
  ]);
});

await test("two phones that tick stops at the same moment both keep their stop", async () => {
  const { records, journals } = listener();
  await journals.createIfAbsent("checkout-1", { walk: "harbour-loop", visitedStops: "[]" });
  records.beforeUpdate = () =>
    markStop(journals, { walk: "harbour-loop", stop: "fish-market", visited: true });

  const visited = await markStop(journals, {
    walk: "harbour-loop",
    stop: "ferry-steps",
    visited: true,
  });

  assert.deepEqual(visited, ["ferry-steps", "fish-market"]);
});

await test("a stop can be unticked without touching another walk's journal", async () => {
  const { journals } = listener();
  await markStop(journals, { walk: "harbour-loop", stop: "ferry-steps", visited: true });
  await markStop(journals, { walk: "salt-marsh", stop: "tide-pool", visited: true });

  await markStop(journals, { walk: "harbour-loop", stop: "ferry-steps", visited: false });

  assert.deepEqual(await readVisitedStops(journals, "harbour-loop"), []);
  assert.deepEqual(await readVisitedStops(journals, "salt-marsh"), ["tide-pool"]);
});
