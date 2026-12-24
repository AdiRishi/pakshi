import { afterEach, assert, beforeEach, expect, it, vi } from "vitest";

import { forgetJobs, open, publishNew, saved, type Collections, type Site } from "../site.ts";

const collections = {
  walks: {
    fields: {
      title: { type: "text", required: true, localized: true },
      slug: { type: "text", unique: true, required: true },
      time: { type: "datetime", required: true },
    },
  },
} as const satisfies Collections;

const name = "walks";
const walk = { title: "Harbour Loop", slug: "harbour", time: "2027-03-12T09:00:00.000Z" };
const later = "2027-03-12T10:00:00.000Z";
let site: Site;
beforeEach(async () => {
  forgetJobs();
  site = await open(collections);
});
afterEach(() => vi.useRealTimers());

async function draft(id: string, locale = "en") {
  const result = await site.draft(name, id, locale);
  assert(result);
  return result;
}
const create = (data = walk) => saved(site.save(name, { locale: "en", data }));

it("applies a shared correction to live translations without releasing unfinished work", async () => {
  const { id } = await publishNew(site, name, walk);
  const french = await draft(id, "fr");
  const translation = { ...french.data, title: "Circuit du port" };
  const translated = await saved(
    site.publish(name, await saved(site.save(name, { ...french, data: translation }))),
  );
  await saved(site.save(name, { ...translated, data: { ...translation, title: "Unfinished" } }));
  const corrected = await saved(
    site.save(name, { ...(await draft(id)), data: { ...walk, time: later } }),
  );
  expect((await site.get(name, id, { locale: "fr" }))?.data).toEqual(translation);
  await saved(site.publish(name, corrected));
  const expected = { ...translation, time: later };
  expect((await site.get(name, id, { locale: "fr" }))?.data).toEqual(expected);
  expect((await draft(id, "fr")).data).toEqual({ ...expected, title: "Unfinished" });
});

it("keeps the first of two competing saves and refuses to publish the version it replaced", async () => {
  const entry = await create();
  const outcomes = await Promise.all(
    ["North", "South"].map((title) => site.save(name, { ...entry, data: { ...walk, title } })),
  );
  const winner = outcomes.find((change) => change.status === "saved");
  assert(winner?.status === "saved");
  expect(outcomes).toContainEqual({ status: "conflict" });
  const history = await site.history(name, entry.id);
  expect(history.map((revision) => revision.data.title)).toEqual([
    winner.draft.data.title,
    walk.title,
  ]);
  expect(await site.publish(name, entry)).toEqual({ status: "conflict" });
  expect(await site.get(name, entry.id)).toBeNull();
});

it("refuses an editor that shows other fields than the site has now", async () => {
  const entry = await create();
  const { collections: shown } = await site.staff("config", null);
  const { fieldsVersion = "" } = shown[name] ?? {};
  const { fields } = collections.walks;
  const now = await open({ walks: { fields: { ...fields, note: { type: "text" } } } });
  const current = await now.draft(name, entry.id);
  assert(current);
  const { id, locale, version } = current;
  const input = { collection: name, id, locale, version, fieldsVersion };
  expect(await now.staff("save", { ...input, data: walk })).toEqual({ status: "changed" });
  expect(await now.staff("publish", input)).toEqual({ status: "changed" });
});

it("lets only one entry take a unique value and keeps the other's draft", async () => {
  const drafts = [await create(), await create()];
  const outcomes = await Promise.all(drafts.map((entry) => site.publish(name, entry)));
  expect(outcomes).toContainEqual({ status: "invalid", errors: { slug: "unique" } });
  const { items } = await site.list(name, { where: { slug: "harbour" } });
  expect(items).toHaveLength(1);
  const refused = drafts.find(({ id }) => id !== items[0]?.id);
  assert(refused);
  expect(await draft(refused.id)).toEqual(refused);
});

it("restores a snapshot to the draft without replacing the live version", async () => {
  const first = await publishNew(site, name, walk);
  assert(first.live);
  const edited = await saved(site.save(name, { ...first, data: { ...walk, time: later } }));
  const updated = await saved(site.publish(name, edited));
  const restored = await saved(site.restore(name, { ...updated, revision: first.live.revision }));
  expect(restored.data).toEqual(walk);
  expect(restored.live?.data.time).toBe(later);
});

it("opens a preview once, within a minute, and only while its draft is unchanged", async () => {
  const entry = await create();
  const issue = async () => {
    const link = await site.issuePreview(name, entry);
    assert(link.status === "issued");
    return link;
  };
  const { token } = await issue();
  expect(await site.preview(token)).toMatchObject({ data: walk });
  expect(await site.preview(token)).toBeNull();
  const late = await issue();
  vi.setSystemTime(late.expiresAt);
  expect(await site.preview(late.token)).toBeNull();
  const stale = await issue();
  await saved(site.save(name, { ...entry, data: { ...walk, time: later } }));
  expect(await site.preview(stale.token)).toBeNull();
});

it("publishes the scheduled snapshot once without discarding later drafts", async () => {
  const entry = await create();
  const at = Date.now() + 60_000;
  const scheduled = await saved(site.schedule(name, { ...entry, at }));
  const pending = { ...walk, time: later };
  await saved(site.save(name, { ...scheduled, data: pending }));
  await site.minute();
  expect(await site.get(name, entry.id)).toBeNull();
  vi.setSystemTime(at);
  await Promise.all([site.minute(), site.minute()]);
  expect(await draft(entry.id)).toMatchObject({
    data: pending,
    live: { data: walk },
    scheduledAt: null,
  });
  const history = await site.history(name, entry.id);
  expect(history.filter(({ action }) => action === "publish")).toMatchObject([
    { actor: "publisher" },
  ]);
});

it("cancels a scheduled publication when the original publisher loses access", async () => {
  const entry = await create();
  const at = Date.now() + 60_000;
  await saved(site.schedule(name, { ...entry, at }));
  vi.setSystemTime(at);
  await site.minute(() => false);
  await site.minute();
  expect(await site.get(name, entry.id)).toBeNull();
  expect((await site.history(name, entry.id))[0]?.action).toBe("cancel");
});

it("does not let a scheduled translation undo a correction published since", async () => {
  const { id } = await publishNew(site, name, walk);
  const french = await draft(id, "fr");
  const data = { ...french.data, title: "Circuit du port" };
  const translation = await saved(site.save(name, { ...french, data }));
  const at = Date.now() + 60_000;
  await saved(site.schedule(name, { ...translation, at }));
  const edited = { ...(await draft(id)), data: { ...walk, time: later } };
  await saved(site.publish(name, await saved(site.save(name, edited))));
  vi.setSystemTime(at);
  await site.minute();
  expect((await site.get(name, id))?.data.time).toBe(later);
  expect(await draft(id, "fr")).toMatchObject({ live: null, data: { ...data, time: later } });
});

it("finds drafts by their text in one language and lists each once across pages", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const ids: string[] = [];
  for (const slug of ["one", "two", "three"]) {
    vi.setSystemTime(Date.now() + 1000);
    ids.unshift((await create({ ...walk, slug })).id);
  }
  await create({ ...walk, title: "Pier" });
  const query = { locale: "en", q: "LOOP", limit: 2 };
  const first = await site.drafts(name, query);
  assert(first.nextCursor);
  const second = await site.drafts(name, { ...query, cursor: first.nextCursor });
  expect([...first.items, ...second.items].map(({ id }) => id)).toEqual(ids);
  expect(second.nextCursor).toBeNull();
  expect((await site.drafts(name, { locale: "fr", q: "Loop" })).items).toEqual([]);
});
