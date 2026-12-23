import type { Change, ContentConfig, Draft } from "@repo/content-contract";
import { env } from "cloudflare:workers";
import { afterEach, assert, beforeEach, expect, it, vi } from "vitest";

import { makeContent } from "../../src/index.ts";

const config: ContentConfig = {
  id: "content",
  defaultLocale: "en",
  locales: ["en", "fr"],
  collections: {
    walks: {
      publishing: true,
      fields: {
        title: { type: "text", required: true, localized: true },
        slug: { type: "text", unique: true, required: true },
        time: { type: "datetime", required: true },
      },
      indexes: [["time"]],
    },
  },
};

const name = "walks";
const editor = "editor";
const publisher = "publisher";
const walk = { title: "Harbour Loop", slug: "harbour", time: "2027-03-12T09:00:00.000Z" };
const later = "2027-03-12T10:00:00.000Z";
const content = makeContent(env.DB, config);
beforeEach(() => content.initialize());
afterEach(() => vi.useRealTimers());

async function saved(result: Promise<Change>) {
  const change = await result;
  assert(change.status === "saved", JSON.stringify(change));
  return change.draft;
}

async function draft(id: string, locale = "en") {
  const result = await content.draft(name, id, locale);
  assert(result);
  return result;
}

function create() {
  return saved(content.save(name, { locale: "en", data: walk }, editor));
}

function publish(current: Draft) {
  return saved(content.publish(name, current, publisher));
}

it("applies a shared correction to live translations without releasing unfinished work", async () => {
  const { id } = await publish(await create());
  const french = await draft(id, "fr");
  expect(french.data).toEqual({ slug: "harbour", time: walk.time });
  const translation = { ...french.data, title: "Circuit du port" };
  const translated = await publish(
    await saved(content.save(name, { ...french, data: translation }, editor)),
  );
  await saved(
    content.save(name, { ...translated, data: { ...translation, title: "Unfinished" } }, editor),
  );
  const corrected = await saved(
    content.save(name, { ...(await draft(id)), data: { ...walk, time: later } }, editor),
  );
  expect((await content.get(name, id, { locale: "fr" }))?.data).toEqual(translation);
  await publish(corrected);
  expect((await content.get(name, id, { locale: "fr" }))?.data).toEqual({
    ...translation,
    time: later,
  });
  expect((await draft(id, "fr")).data).toEqual({
    ...translation,
    time: later,
    title: "Unfinished",
  });
});

it("prevents a competing save from overwriting the winner or recording a false revision", async () => {
  const entry = await create();
  const outcomes = await Promise.all(
    ["North", "South"].map((title) =>
      content.save(name, { ...entry, data: { ...walk, title } }, editor),
    ),
  );
  expect(outcomes.map((outcome) => outcome.status).sort()).toEqual(["conflict", "saved"]);
  const winner = outcomes.find((change) => change.status === "saved");
  assert(winner);
  const revisions = await content.history(name, entry.id, "en");
  expect(revisions.map((revision) => revision.data.title)).toEqual([
    winner.draft.data.title,
    walk.title,
  ]);
  expect(await content.publish(name, entry, publisher)).toEqual({ status: "conflict" });
  expect(await content.get(name, entry.id, {})).toBeNull();
});

it("rolls back publication and keeps the editable draft when the slug is already live", async () => {
  const first = await publish(await create());
  const other = await create();
  expect(await content.publish(name, other, publisher)).toEqual({
    status: "invalid",
    errors: { slug: "unique" },
  });
  expect(await draft(other.id)).toEqual(other);
  expect((await content.get(name, first.id, {}))?.data).toEqual(walk);
});

it("restores a snapshot to the draft without replacing the live version", async () => {
  const first = await publish(await create());
  assert(first.live);
  const updated = await publish(
    await saved(content.save(name, { ...first, data: { ...walk, time: later } }, editor)),
  );
  const restored = await saved(
    content.restore(name, { ...updated, revision: first.live.revision }, editor),
  );
  expect(restored.data).toEqual(walk);
  expect(restored.live?.data.time).toBe(later);
});

it("consumes a preview once and rejects a link after its draft changes", async () => {
  const entry = await create();
  const link = await content.issuePreview(name, entry);
  assert(link);
  const previews = await Promise.all([content.preview(link.token), content.preview(link.token)]);
  expect(previews.filter(Boolean)).toMatchObject([{ data: walk }]);
  const stale = await content.issuePreview(name, entry);
  assert(stale);
  await saved(content.save(name, { ...entry, data: { ...walk, time: later } }, editor));
  expect(await content.preview(stale.token)).toBeNull();
  expect(await content.get(name, entry.id, {})).toBeNull();
});

it("invalidates outstanding previews on deployment and refuses requests from previous site bindings", async () => {
  const entry = await create();
  await content.setPreviewRelease("calendar:1");
  const before = await content.issuePreview(name, entry);
  assert(before);
  await content.setPreviewRelease("redesign:2");
  expect(await content.preview(before.token, false, "redesign:2")).toBeNull();
  const current = await content.issuePreview(name, entry);
  assert(current);
  expect(await content.preview(current.token, false, "calendar:1")).toBeNull();
  await content.setPreviewRelease("redesign:2");
  expect(await content.preview(current.token, false, "redesign:2")).toMatchObject({ data: walk });
});

it("publishes visible entries while a rollback hides a full batch of earlier schedules", async () => {
  const extra = { publishing: true, fields: { title: { type: "text" } } } as const;
  const expanded = makeContent(env.DB, {
    ...config,
    collections: { ...config.collections, guides: extra },
  });
  await expanded.initialize();
  const at = Date.now() + 60_000;
  for (let i = 0; i < 10; i++) {
    const entry = await saved(
      expanded.save("guides", { locale: "en", data: { title: "Guide " + i } }, editor),
    );
    await saved(expanded.schedule("guides", { ...entry, at }, publisher));
  }
  const visible = await create();
  await saved(content.schedule(name, { ...visible, at: at + 1 }, publisher));
  vi.setSystemTime(at + 1);
  await content.drain(async () => true);
  expect((await content.get(name, visible.id, {}))?.data).toEqual(walk);
  await expanded.drain(async () => true);
  expect((await expanded.list("guides", {})).items).toHaveLength(10);
});

it("publishes the scheduled snapshot once without discarding subsequent drafts", async () => {
  const entry = await create();
  const at = Date.now() + 60_000;
  const scheduled = await saved(content.schedule(name, { ...entry, at }, publisher));
  const pending = { ...walk, time: later };
  await saved(content.save(name, { ...scheduled, data: pending }, editor));
  await content.drain(async () => true);
  expect(await content.get(name, entry.id, {})).toBeNull();
  vi.setSystemTime(at);
  await Promise.all([
    content.drain(async (actor) => actor === publisher),
    content.drain(async (actor) => actor === publisher),
  ]);
  const next = await draft(entry.id);
  expect(next.live?.data).toEqual(walk);
  expect(next.data).toEqual(pending);
  expect(next.scheduledAt).toBeNull();
  expect(
    (await content.history(name, entry.id, "en")).filter((r) => r.action === "publish"),
  ).toHaveLength(1);
});

it("cancels a scheduled publication when the original publisher loses access", async () => {
  const entry = await create();
  const at = Date.now() + 60_000;
  await saved(content.schedule(name, { ...entry, at }, publisher));
  vi.setSystemTime(at);
  await content.drain(async () => false);
  expect((await draft(entry.id)).scheduledAt).toBeNull();
  await content.drain(async () => true);
  expect(await content.get(name, entry.id, {})).toBeNull();
});

it("keeps shared slugs unique even when different entries are live in different languages", async () => {
  const first = await publish(await create());
  const other = await saved(
    content.save(name, { locale: "fr", data: { ...walk, title: "Circuit du port" } }, editor),
  );
  expect(await content.publish(name, other, publisher)).toEqual({
    status: "invalid",
    errors: { slug: "unique" },
  });
  await saved(content.withdraw(name, first, publisher));
  expect((await publish(other)).live?.data.title).toBe("Circuit du port");
});

it("finds untranslated entries by shared fields but never searches another locale's draft", async () => {
  const { id } = await create();
  const shared = await content.drafts(name, { locale: "fr", q: "HARBOUR" });
  expect(shared.items).toMatchObject([{ id, locale: "fr", data: { slug: "harbour" } }]);
  const local = await content.drafts(name, { locale: "fr", q: "Loop" });
  expect(local.items).toEqual([]);
});

it("a pending translation cannot reverse a published meeting time correction", async () => {
  const { id } = await publish(await create());
  const french = await draft(id, "fr");
  const translation = await saved(
    content.save(name, { ...french, data: { ...french.data, title: "Circuit du port" } }, editor),
  );
  const at = Date.now() + 60_000;
  await saved(content.schedule(name, { ...translation, at }, publisher));
  await publish(
    await saved(
      content.save(name, { ...(await draft(id)), data: { ...walk, time: later } }, editor),
    ),
  );
  vi.setSystemTime(at);
  await content.drain(async () => true);
  expect((await content.get(name, id, {}))?.data.time).toBe(later);
  expect(await draft(id, "fr")).toMatchObject({
    live: null,
    scheduledAt: null,
    data: { time: later, title: "Circuit du port" },
  });
});
