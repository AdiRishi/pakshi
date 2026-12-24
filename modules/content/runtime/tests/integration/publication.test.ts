import { afterEach, assert, beforeEach, expect, it, vi } from "vitest";

import {
  beforeChange,
  forgetJobs,
  open,
  publishNew,
  saved,
  type Collections,
  type Site,
} from "../site.ts";

const collections = {
  walks: {
    fields: {
      title: { type: "text", required: true, localized: true },
      slug: { type: "text", unique: true, required: true },
      time: { type: "datetime", required: true },
    },
    indexes: [["time"]],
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
const create = () => saved(site.save(name, { locale: "en", data: walk }));

it("applies a shared correction to live translations without releasing unfinished work", async () => {
  const { id } = await publishNew(site, name, walk);
  const french = await draft(id, "fr");
  expect(french.data).toEqual({ slug: "harbour", time: walk.time });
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

it("prevents a competing save from overwriting the winner or recording a false revision", async () => {
  const entry = await create();
  const outcomes = await Promise.all(
    ["North", "South"].map((title) => site.save(name, { ...entry, data: { ...walk, title } })),
  );
  expect(outcomes.map((outcome) => outcome.status).sort()).toEqual(["conflict", "saved"]);
  const winner = outcomes.find((change) => change.status === "saved");
  assert(winner?.status === "saved");
  const history = await site.history(name, entry.id);
  expect(history.map((revision) => revision.data.title)).toEqual([
    winner.draft.data.title,
    walk.title,
  ]);
  expect(await site.publish(name, entry)).toEqual({ status: "conflict" });
  expect(await site.get(name, entry.id)).toBeNull();
});

it("refuses to publish a slug that is already live and keeps the draft", async () => {
  const first = await publishNew(site, name, walk);
  const other = await create();
  expect(await site.publish(name, other)).toEqual({
    status: "invalid",
    errors: { slug: "unique" },
  });
  expect(await draft(other.id)).toEqual(other);
  expect((await site.get(name, first.id))?.data).toEqual(walk);
});

it("lets only one of two entries that are published together take a slug", async () => {
  const drafts = [await create(), await create()];
  const outcomes = await Promise.all(drafts.map((entry) => site.publish(name, entry)));
  expect(outcomes.map(({ status }) => status).sort()).toEqual(["invalid", "saved"]);
  expect((await site.list(name, { where: { slug: "harbour" } })).items).toHaveLength(1);
});

it("keeps shared slugs unique even when different entries are live in different languages", async () => {
  const first = await publishNew(site, name, walk);
  const other = await saved(
    site.save(name, { locale: "fr", data: { ...walk, title: "Circuit du port" } }),
  );
  expect(await site.publish(name, other)).toEqual({
    status: "invalid",
    errors: { slug: "unique" },
  });
  await saved(site.withdraw(name, first));
  expect((await saved(site.publish(name, other))).live?.data.title).toBe("Circuit du port");
});

it("lets each language reuse a translated value that is unique within it", async () => {
  const path = { type: "text", unique: true, localized: true } as const;
  const pages = await open({ pages: { fields: { path } } });
  await publishNew(pages, "pages", { path: "contact" });
  const french = await saved(pages.save("pages", { locale: "fr", data: { path: "contact" } }));
  await saved(pages.publish("pages", french));
  const again = await saved(pages.save("pages", { locale: "fr", data: { path: "contact" } }));
  expect(await pages.publish("pages", again)).toEqual({
    status: "invalid",
    errors: { path: "unique" },
  });
});

it("restores a snapshot to the draft without replacing the live version", async () => {
  const first = await publishNew(site, name, walk);
  assert(first.live);
  const updated = await saved(
    site.publish(name, await saved(site.save(name, { ...first, data: { ...walk, time: later } }))),
  );
  const restored = await saved(site.restore(name, { ...updated, revision: first.live.revision }));
  expect(restored.data).toEqual(walk);
  expect(restored.live?.data.time).toBe(later);
});

it("consumes a preview once and rejects a link after its draft changes", async () => {
  const entry = await create();
  const link = await site.issuePreview(name, entry);
  assert(link.status === "issued");
  expect(link.url).toBe("https://walks.example/__pakshi/preview");
  const previews = await Promise.all([site.preview(link.token), site.preview(link.token)]);
  expect(previews.filter(Boolean)).toMatchObject([{ data: walk }]);
  const stale = await site.issuePreview(name, entry);
  assert(stale.status === "issued");
  await saved(site.save(name, { ...entry, data: { ...walk, time: later } }));
  expect(await site.preview(stale.token)).toBeNull();
  expect(await site.issuePreview(name, entry)).toEqual({ status: "conflict" });
  expect(await site.get(name, entry.id)).toBeNull();
});

it("stops accepting a preview after a minute", async () => {
  const link = await site.issuePreview(name, await create());
  assert(link.status === "issued");
  vi.setSystemTime(link.expiresAt);
  expect(await site.preview(link.token)).toBeNull();
});

it("refuses an editor that shows other fields than the site has now", async () => {
  const route = (field: string) => ({
    [name]: {
      fields: {
        title: { type: "text", label: field },
        route: { type: "group", fields: { [field]: { type: "text" } } },
      } as const,
    },
  });
  const old = await open(route("start"));
  const entry = await saved(old.save(name, { locale: "en", data: { title: "Loop" } }));
  const { collections } = await old.staff("config", null);
  const { fieldsVersion = "" } = collections[name] ?? {};
  const now = await open(route("finish"));
  const current = await now.draft(name, entry.id);
  assert(current);
  const { id, locale, version } = current;
  const input = { collection: name, id, locale, version, fieldsVersion };
  const changed = { status: "changed" };
  expect(await now.staff("publish", input)).toEqual(changed);
  expect(await now.staff("save", { ...input, data: {} })).toEqual(changed);
  expect(await now.staff("preview", input)).toEqual(changed);
  expect(await now.staff("delete", input)).toEqual(changed);
  expect(await now.draft(name, id)).toEqual(current);
});

it("publishes the scheduled snapshot once without discarding subsequent drafts", async () => {
  const entry = await create();
  const at = Date.now() + 60_000;
  const scheduled = await saved(site.schedule(name, { ...entry, at }));
  expect(scheduled.scheduledAt).toBe(at);
  const pending = { ...walk, time: later };
  await saved(site.save(name, { ...scheduled, data: pending }));
  await site.minute();
  expect(await site.get(name, entry.id)).toBeNull();
  vi.setSystemTime(at);
  await Promise.all([site.minute((member) => member === "publisher"), site.minute()]);
  const next = await draft(entry.id);
  expect(next.live?.data).toEqual(walk);
  expect(next.data).toEqual(pending);
  expect(next.scheduledAt).toBeNull();
  const history = await site.history(name, entry.id);
  expect(history.filter(({ action }) => action === "publish")).toMatchObject([
    { actor: "publisher" },
  ]);
});

it("follows only the latest of two schedules for the same entry", async () => {
  const entry = await create();
  const at = Date.now() + 60_000;
  const first = await saved(site.schedule(name, { ...entry, at }));
  const edited = await saved(site.save(name, { ...first, data: { ...walk, time: later } }));
  await saved(site.schedule(name, { ...edited, at: at + 60_000 }));
  vi.setSystemTime(at);
  await site.minute();
  expect(await site.get(name, entry.id)).toBeNull();
  vi.setSystemTime(at + 60_000);
  await site.minute();
  expect((await site.get(name, entry.id))?.data.time).toBe(later);
});

it("cancels a scheduled publication when the original publisher loses access", async () => {
  const entry = await create();
  const at = Date.now() + 60_000;
  await saved(site.schedule(name, { ...entry, at }));
  vi.setSystemTime(at);
  await site.minute(() => false);
  expect((await draft(entry.id)).scheduledAt).toBeNull();
  await site.minute();
  expect(await site.get(name, entry.id)).toBeNull();
  expect((await site.history(name, entry.id))[0]?.action).toBe("cancel");
});

it("carries out a schedule although an edit commits just before it", async () => {
  const entry = await create();
  const at = Date.now() + 60_000;
  const scheduled = await saved(site.schedule(name, { ...entry, at }));
  const pending = { ...walk, title: "Later edit" };
  const racing = await open(collections, {
    db: beforeChange(() => saved(site.save(name, { ...scheduled, data: pending }))),
  });
  vi.setSystemTime(at);
  await racing.minute();
  const result = await draft(entry.id);
  expect(result.live?.data).toEqual(walk);
  expect(result.data).toEqual(pending);
});

it("publishes a schedule although a rollback hides its collection", async () => {
  const guides = { fields: { title: { type: "text" } } } as const;
  const expanded = await open({ ...collections, guides });
  const guide = await saved(expanded.save("guides", { locale: "en", data: { title: "Lee" } }));
  const at = Date.now() + 60_000;
  await saved(expanded.schedule("guides", { ...guide, at }));
  const earlier = await open(collections, { hides: true });
  vi.setSystemTime(at);
  await earlier.minute();
  const restored = await open({ ...collections, guides });
  expect((await restored.list("guides")).items).toMatchObject([{ data: { title: "Lee" } }]);
});

it("finds untranslated entries by shared fields but never searches another locale's draft", async () => {
  const { id } = await create();
  await saved(site.save(name, { locale: "en", data: { ...walk, title: "Pier", slug: "pier" } }));
  const shared = await site.drafts(name, { locale: "fr", q: "HARBOUR" });
  expect(shared.items).toMatchObject([{ id, locale: "fr", data: { slug: "harbour" } }]);
  expect((await site.drafts(name, { locale: "fr", q: "Loop" })).items).toEqual([]);
  expect((await site.drafts(name, { locale: "en", q: "Loop" })).items).toMatchObject([{ id }]);
});

it("searches the text inside groups but not the names of their fields", async () => {
  const route = { type: "group", fields: { surface: { type: "text" } } } as const;
  const trails = await open({ trails: { fields: { route } } });
  const { id } = await saved(
    trails.save("trails", { locale: "en", data: { route: { surface: "Gravel" } } }),
  );
  expect((await trails.drafts("trails", { locale: "en", q: "gravel" })).items).toMatchObject([
    { id },
  ]);
  expect((await trails.drafts("trails", { locale: "en", q: "surface" })).items).toEqual([]);
});

it("lists every draft once, newest change first", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const ids: string[] = [];
  for (let index = 0; index < 5; index++) {
    if (index !== 2) vi.setSystemTime(Date.now() + 1000);
    const data = { ...walk, slug: "walk-" + index };
    ids.unshift((await saved(site.save(name, { locale: "en", data }))).id);
  }
  const found: string[] = [];
  let cursor: string | null | undefined;
  while (cursor !== null) {
    const page = await site.drafts(name, { locale: "en", limit: 2, ...(cursor && { cursor }) });
    found.push(...page.items.map(({ id }) => id));
    cursor = page.nextCursor;
  }
  expect(found.toSorted()).toEqual(ids.toSorted());
  expect([found[0], found[1], found[4]]).toEqual([ids[0], ids[1], ids[4]]);
  await expect(site.drafts(name, { locale: "en", cursor: "invalid" })).rejects.toThrow(
    /different query/u,
  );
});

it("a pending translation cannot reverse a published meeting time correction", async () => {
  const { id } = await publishNew(site, name, walk);
  const french = await draft(id, "fr");
  const translation = await saved(
    site.save(name, { ...french, data: { ...french.data, title: "Circuit du port" } }),
  );
  const at = Date.now() + 60_000;
  await saved(site.schedule(name, { ...translation, at }));
  await saved(
    site.publish(
      name,
      await saved(site.save(name, { ...(await draft(id)), data: { ...walk, time: later } })),
    ),
  );
  vi.setSystemTime(at);
  await site.minute();
  expect((await site.get(name, id))?.data.time).toBe(later);
  expect(await draft(id, "fr")).toMatchObject({
    live: null,
    scheduledAt: null,
    data: { time: later, title: "Circuit du port" },
  });
});

it("keeps a history of who changed each language and what they did", async () => {
  const entry = await saved(site.save(name, { locale: "en", data: walk }, "ada"));
  await saved(site.publish(name, entry, "lee"));
  expect(await site.history(name, entry.id)).toMatchObject([
    { action: "publish", actor: "lee", data: walk },
    { action: "save", actor: "ada", data: walk },
  ]);
  expect(await site.history(name, entry.id, "fr")).toEqual([]);
});
