import type { Fields } from "@repo/content-contract";
import { env } from "cloudflare:workers";
import { afterEach, assert, beforeEach, expect, it, vi } from "vitest";

import { forgetJobs, open, publishNew, saved, watch, type Site } from "../site.ts";

const title = { type: "text", localized: true, required: true } as const;
const text = { type: "text" } as const;
const number = { type: "number" } as const;

beforeEach(forgetJobs);
afterEach(() => vi.useRealTimers());

const walks = (fields: Fields, indexes: readonly string[][] = [], hides = false) =>
  open({ walks: { fields, indexes } }, { hides });
/** Goes back to a release that lacks some fields. */
const earlier = (fields: Fields) => walks(fields, [], true);

it("uses each build's name for the same draft, live value, history and index", async () => {
  const point = { type: "text", localized: true, required: true } as const;
  const original = await walks({ meetingPoint: point }, [["meetingPoint"]]);
  const live = await publishNew(original, "walks", { meetingPoint: "Clock tower" });
  assert(live.live);
  const renamed = await walks({ startLocation: { ...point, key: "meetingPoint" } }, [
    ["startLocation"],
  ]);
  const current = await renamed.draft("walks", live.id);
  assert(current);
  expect(current.data).toEqual({ startLocation: "Clock tower" });
  expect(current.live).toEqual({ ...live.live, data: { startLocation: "Clock tower" } });
  expect(await renamed.publish("walks", live)).toEqual({ status: "conflict" });
  const data = { startLocation: "Pier" };
  const edited = await saved(renamed.save("walks", { ...current, data }));
  expect((await renamed.drafts("walks", { locale: "en", q: "Pier" })).items).toEqual([edited]);
  const grant = await renamed.issuePreview("walks", edited);
  assert(grant.status === "issued");
  expect((await renamed.preview(grant.token))?.data).toEqual(data);
  expect((await original.get("walks", live.id))?.data).toEqual({ meetingPoint: "Clock tower" });
  const published = await saved(renamed.publish("walks", edited));
  const page = await renamed.list("walks", { where: data, orderBy: { startLocation: "asc" } });
  expect(page.items).toEqual([published.live]);
  const previous = await original.list("walks", { where: { meetingPoint: "Pier" } });
  expect(previous.items[0]?.data).toEqual({ meetingPoint: "Pier" });
  expect((await renamed.history("walks", live.id)).at(-1)?.data).toEqual({
    startLocation: "Clock tower",
  });
  const restored = await saved(
    renamed.restore("walks", { ...published, revision: live.live.revision }),
  );
  expect(restored.data).toEqual({ startLocation: "Clock tower" });
});

it("publishes a reviewed snapshot after a rename and keeps a reused name independent", async () => {
  const original = await walks({ title, meetingPoint: text });
  const first = await saved(
    original.save("walks", {
      locale: "en",
      data: { title: "Harbour", meetingPoint: "Clock tower" },
    }),
  );
  const at = Date.now() + 60_000;
  await saved(original.schedule("walks", { ...first, at }));
  const renamed = await walks({
    title,
    startLocation: { type: "text", key: "meetingPoint" },
    meetingPoint: { type: "text", key: "assemblyArea" },
  });
  const current = await renamed.draft("walks", first.id);
  assert(current);
  const data = { title: "Harbour", startLocation: "Pier", meetingPoint: "Park" };
  await saved(renamed.save("walks", { ...current, data }));
  vi.setSystemTime(at);
  await renamed.minute();
  const reviewed = await renamed.draft("walks", first.id);
  assert(reviewed);
  expect(reviewed.live?.data).toEqual({ title: "Harbour", startLocation: "Clock tower" });
  expect(reviewed.data).toEqual(data);
  await saved(renamed.publish("walks", reviewed));
  const old = await original.draft("walks", first.id);
  assert(old);
  expect(old.data).toEqual({ title: "Harbour", meetingPoint: "Pier" });
  const cleared = await saved(original.save("walks", { ...old, data: { title: "Loop" } }));
  await saved(original.publish("walks", cleared));
  expect((await renamed.get("walks", first.id))?.data).toEqual({
    title: "Loop",
    meetingPoint: "Park",
  });
});

it("reports a taken value under the editor's name for a renamed field", async () => {
  const original = await walks({ slug: { type: "text", unique: true } });
  await publishNew(original, "walks", { slug: "loop" });
  const renamed = await walks({ path: { type: "text", unique: true, key: "slug" } });
  const second = await saved(renamed.save("walks", { locale: "en", data: { path: "loop" } }));
  expect(await renamed.publish("walks", second)).toEqual({
    status: "invalid",
    errors: { path: "unique" },
  });
});

it("adds a unique rule only once the live entries follow it", async () => {
  const original = await walks({ slug: text });
  const first = await publishNew(original, "walks", { slug: "loop" });
  await publishNew(original, "walks", { slug: "loop" });
  const strict = { slug: { type: "text", unique: true } } as const;
  await expect(walks(strict)).rejects.toThrow(/walks allows one record per slug.*once: 1/u);
  await saved(original.withdraw("walks", first));
  await walks(strict);
});

it("requires a new review when the same field names refer to different values", async () => {
  const original = await walks({ start: text, end: text });
  const first = await saved(
    original.save("walks", { locale: "en", data: { start: "Pier", end: "Cove" } }),
  );
  const reverse = await walks({
    start: { type: "text", key: "end" },
    end: { type: "text", key: "start" },
  });
  expect(await reverse.publish("walks", first)).toEqual({ status: "conflict" });
  expect((await reverse.draft("walks", first.id))?.data).toEqual({ start: "Cove", end: "Pier" });
});

it("requires a fresh review when a field appears, without changing the stored draft", async () => {
  const original = await walks({ title });
  const live = await publishNew(original, "walks", { title: "Pier" });
  const next = await walks({ distance: number, title: { ...title, label: "Name" } }, [
    ["distance"],
  ]);
  const current = await next.draft("walks", live.id);
  assert(current);
  expect(current).toEqual({ ...live, version: current.version });
  expect(await next.publish("walks", live)).toEqual({ status: "conflict" });
  const query = { where: { distance: 5 } };
  expect((await next.list("walks", query)).items).toEqual([]);
  const edit = await saved(
    next.save("walks", { ...current, data: { ...current.data, distance: 5 } }),
  );
  const reordered = await walks({ title, distance: number });
  const published = await saved(reordered.publish("walks", edit));
  expect((await next.list("walks", query)).items).toEqual([published.live]);
});

it("keeps hidden shared and translated draft values separate from their published values", async () => {
  const everything = {
    title,
    distance: number,
    note: { type: "text", localized: true },
  } as const;
  const full = await walks(everything);
  const data = { title: "Pier", distance: 5, note: "Live note" };
  const live = await publishNew(full, "walks", data);
  const pending = { title: "Pier", distance: 9, note: "Draft note" };
  const draft = await saved(full.save("walks", { ...live, data: pending }));
  const limited = await earlier({ title });
  const visible = { title: "Pier" };
  expect((await limited.get("walks", draft.id))?.data).toEqual(visible);
  const current = await limited.draft("walks", draft.id);
  assert(current);
  expect(current.data).toEqual(visible);
  expect(await full.save("walks", { ...current, data: { title: "Harbour" } })).toEqual({
    status: "conflict",
  });
  expect((await limited.drafts("walks", { locale: "en", q: "Draft note" })).items).toEqual([]);
  expect((await limited.history("walks", draft.id))[0]?.data).toEqual(visible);
  const issue = async () => {
    const grant = await limited.issuePreview("walks", current);
    assert(grant.status === "issued");
    return grant.token;
  };
  expect((await limited.preview(await issue()))?.data).toEqual(visible);
  expect(await full.preview(await issue())).toBeNull();
  const edit = await saved(limited.save("walks", { ...current, data: { title: "Harbour" } }));
  await saved(limited.publish("walks", edit));

  const again = await walks(everything);
  const restored = await again.draft("walks", draft.id);
  expect(restored?.data).toEqual({ ...pending, title: "Harbour" });
  expect(restored?.live?.data).toEqual({ ...data, title: "Harbour" });
  expect((await again.list("walks", { where: { distance: 5 } })).items).toEqual([restored?.live]);
});

it("stops a release whose fields would lose or misread stored values, and says how to fix it", async () => {
  const length = { type: "select", options: ["short", "long"] } as const;
  const original = await walks({ title, distance: number, length });
  await saved(
    original.save("walks", {
      locale: "en",
      data: { title: "Pier", distance: 5, length: "long" },
    }),
  );
  const refusals: readonly (readonly [Fields, RegExp])[] = [
    [{ title, length }, /walks\.distance disappeared.*: 1.*key: "distance"/u],
    [{ title, distance: { type: "boolean" }, length }, /walks\.distance .*number values/u],
    [
      { title: { ...title, localized: false }, distance: number, length },
      /walks\.title cannot stop having translations.*: 1/u,
    ],
    [
      { title, distance: { ...number, localized: true }, length },
      /walks\.distance cannot start having translations.*: 1/u,
    ],
    [
      { title, distance: number, length: { type: "select", options: ["short"] } },
      /walks\.length no longer accepts every stored value.*: 1/u,
    ],
  ];
  for (const [fields, message] of refusals) await expect(walks(fields)).rejects.toThrow(message);
  await expect(open({ trails: { fields: { title } } })).rejects.toThrow(
    /collection walks disappeared.*: 1/u,
  );
  expect((await original.drafts("walks", { locale: "en" })).items).toHaveLength(1);
});

it("lets a field become required once every live entry has a value", async () => {
  const original = await walks({ title, distance: number });
  const first = await publishNew(original, "walks", { title: "Pier" });
  const strict = { title, distance: { ...number, required: true } } as const;
  await expect(walks(strict)).rejects.toThrow(/walks\.distance is required.*: 1/u);
  const filled = await saved(
    original.save("walks", { ...first, data: { title: "Pier", distance: 5 } }),
  );
  await expect(walks(strict)).rejects.toThrow(/walks\.distance is required.*: 1/u);
  await saved(original.publish("walks", filled));
  const unfinished = await saved(original.save("walks", { locale: "en", data: { title: "Cove" } }));
  const next = await walks(strict);
  const draft = await next.draft("walks", unfinished.id);
  assert(draft);
  expect(await next.publish("walks", draft)).toEqual({
    status: "invalid",
    errors: { distance: "required" },
  });
});

it("counts hidden and system columns against the D1 limit", async () => {
  const phase = (prefix: string, count: number) =>
    Object.fromEntries(Array.from({ length: count }, (_, index) => [prefix + index, number]));
  const first = await walks(phase("original", 80));
  await earlier(phase("added", 11));
  await expect(earlier(phase("overflow", 6))).rejects.toThrow(
    /walks needs 101 columns, and a table can have 95/u,
  );
  const live = await publishNew(first, "walks", { original0: 10 });
  const renamed = await earlier({ distance: { type: "number", key: "original0" } });
  expect((await renamed.get("walks", live.id))?.data).toEqual({ distance: 10 });
});

it("a new translation inherits only the live value of a hidden shared field", async () => {
  const everything = {
    title,
    distance: number,
    note: { type: "text", localized: true },
  } as const;
  const full = await walks(everything);
  const live = await publishNew(full, "walks", {
    title: "Pier",
    distance: 5,
    note: "English only",
  });
  await saved(full.save("walks", { ...live, data: { ...live.data, distance: 9 } }));

  const limited = await earlier({ title });
  const french = await limited.draft("walks", live.id, "fr");
  assert(french);
  const edit = await saved(limited.save("walks", { ...french, data: { title: "Quai" } }));
  await saved(limited.publish("walks", edit));

  const restored = await (await walks(everything)).draft("walks", live.id, "fr");
  expect(restored?.data).toEqual({ title: "Quai", distance: 9 });
  expect(restored?.live?.data).toEqual({ title: "Quai", distance: 5 });
});

it("keeps a French schedule when an English edit reorders an unchanged group", async () => {
  const name = text;
  const length = number;
  const original = await walks({ title, route: { type: "group", fields: { name, length } } });
  const route = { name: "Shore", length: 6 };
  const first = await saved(
    original.save("walks", { locale: "fr", data: { title: "Quai", route } }),
  );
  const at = Date.now() + 600_000;
  await saved(original.schedule("walks", { ...first, at }));
  const reordered = await walks({ title, route: { type: "group", fields: { length, name } } });
  const english = await reordered.draft("walks", first.id);
  assert(english);
  const data = { title: "Pier", route: { length: 6, name: "Shore" } };
  const edited = await saved(reordered.save("walks", { ...english, data }));
  await saved(reordered.publish("walks", edited));
  expect((await original.draft("walks", first.id, "fr"))?.scheduledAt).toBe(at);
});

it.each([-1, 1])(
  "publishes a hidden correction and a translated title scheduled %i minute apart",
  async (offset) => {
    const full = await walks({ title, distance: number });
    const live = await publishNew(full, "walks", { title: "Pier", distance: 5 });
    const edit = await saved(full.save("walks", { ...live, data: { title: "Pier", distance: 8 } }));
    const at = Date.now() + 120_000;
    await saved(full.schedule("walks", { ...edit, at }));
    const limited = await earlier({ title });
    const translation = await limited.draft("walks", live.id, "fr");
    assert(translation);
    const french = await saved(limited.save("walks", { ...translation, data: { title: "Quai" } }));
    await saved(limited.schedule("walks", { ...french, at: at + offset * 60_000 }));
    for (const time of [at - 60_000, at, at + 60_000]) {
      vi.setSystemTime(time);
      await limited.minute();
    }
    expect((await full.get("walks", live.id, { locale: "fr" }))?.data).toEqual({
      title: "Quai",
      distance: 8,
    });
  },
);

it("restoring a cancellation or withdrawal recovers hidden draft values", async () => {
  const everything = {
    title,
    length: number,
    notes: { type: "text", localized: true },
  } as const;
  const full = await walks(everything);
  const data = { title: "Pier", length: 6, notes: "Low tide" };
  const live = await publishNew(full, "walks", data);
  await saved(full.schedule("walks", { ...live, at: Date.now() + 600_000 }));
  const limited = await earlier({ title });
  const current = await limited.draft("walks", live.id);
  assert(current);
  const canceled = await saved(limited.cancel("walks", current));
  await saved(limited.withdraw("walks", canceled));
  const again = await walks(everything);
  const history = await again.history("walks", live.id);
  for (const action of ["cancel", "withdraw"]) {
    const revision = history.find((item) => item.action === action);
    const draft = await again.draft("walks", live.id);
    assert(revision && draft);
    const restored = await saved(again.restore("walks", { ...draft, revision: revision.id }));
    expect(restored.data).toEqual(data);
  }
});

it.each([
  { change: "correction", shared: { distance: 8 }, local: { note: "Meet by the ferry" } },
  { change: "removal", shared: {}, local: {} },
])(
  "applies a scheduled $change to hidden fields across live translations",
  async ({ shared, local }) => {
    const everything = {
      title,
      distance: number,
      note: { type: "text", localized: true },
    } as const;
    const full = await walks(everything);
    const { id } = await publishNew(full, "walks", { title: "Pier", distance: 5, note: "Old" });
    const french = await full.draft("walks", id, "fr");
    assert(french);
    const translated = { title: "Quai", distance: 5, note: "Sur le quai" };
    const edit = await saved(full.save("walks", { ...french, data: translated }));
    const live = await saved(full.publish("walks", edit));
    const at = Date.now() + 60_000;
    await saved(full.schedule("walks", { ...live, at: at + 60_000 }));

    const english = await full.draft("walks", id);
    assert(english);
    const reviewed = { title: "Harbour", ...shared, ...local };
    const ready = await saved(full.save("walks", { ...english, data: reviewed }));
    const scheduled = await saved(full.schedule("walks", { ...ready, at }));
    const pending = { title: "Unfinished", distance: 12, note: "Private" };
    await saved(full.save("walks", { ...scheduled, data: pending }));

    const limited = await earlier({ title });
    vi.setSystemTime(at);
    await limited.minute();
    expect((await limited.get("walks", id))?.data).toEqual({ title: "Harbour" });
    const published = await full.draft("walks", id);
    expect(published?.data).toEqual(pending);
    expect(published?.live?.data).toEqual(reviewed);
    expect(published?.scheduledAt).toBeNull();
    const peer = await full.draft("walks", id, "fr");
    expect(peer?.data).toEqual({ ...translated, distance: 12 });
    expect(peer?.live?.data).toEqual({ title: "Quai", note: "Sur le quai", ...shared });
    expect(peer?.scheduledAt).toBeNull();
  },
);

it("indexes the reviewed references when a schedule runs with those fields hidden", async () => {
  const collections = {
    leaders: { fields: { name: text } },
    walks: {
      fields: {
        title,
        leader: { type: "reference", collection: "leaders" },
        guides: { type: "reference", collection: "leaders", many: true },
      },
    },
  } as const;
  const site = await open(collections);
  const [lee, kim, ali] = [
    await publishNew(site, "leaders", { name: "Lee" }),
    await publishNew(site, "leaders", { name: "Kim" }),
    await publishNew(site, "leaders", { name: "Ali" }),
  ];
  const walk = await publishNew(site, "walks", {
    title: "Pier",
    leader: lee.id,
    guides: [lee.id],
  });
  const reviewed = await saved(
    site.save("walks", {
      ...walk,
      data: { title: "Pier", leader: kim.id, guides: [ali.id, kim.id] },
    }),
  );
  const at = Date.now() + 60_000;
  const scheduled = await saved(site.schedule("walks", { ...reviewed, at }));
  await saved(site.save("walks", { ...scheduled, data: { title: "Pier", leader: ali.id } }));
  const limited = await earlier({ title });
  vi.setSystemTime(at);
  await limited.minute();

  const page = await site.list("walks", { where: { leader: kim.id, guides: ali.id } });
  expect(page.items).toMatchObject([
    { id: walk.id, data: { leaderId: kim.id, guidesIds: [ali.id, kim.id] } },
  ]);
  expect((await site.list("walks", { where: { guides: lee.id } })).items).toEqual([]);
});

const stops = (parts: Fields) =>
  ({
    title,
    route: { type: "group", fields: { start: text, ...parts } },
    body: { type: "blocks", blocks: { stop: { name: text, ...parts } } },
  }) as const;

it("keeps every value when a field inside a group or a block is added, renamed or hidden", async () => {
  const before = await walks(stops({ note: text }));
  const live = await publishNew(before, "walks", {
    title: "Pier",
    route: { start: "Quay", note: "Steep" },
    body: [
      { type: "stop", data: { name: "Bench", note: "Shade" } },
      { type: "stop", data: { name: "Kiosk", note: "Tea" } },
    ],
  });
  const renamed = await walks(
    stops({ tip: { type: "text", key: "note" }, minutes: { type: "integer" } }),
  );
  const page = await renamed.get("walks", live.id);
  expect(page?.data).toMatchObject({
    route: { start: "Quay", tip: "Steep" },
    body: [{ data: { name: "Bench", tip: "Shade" } }, { data: { name: "Kiosk", tip: "Tea" } }],
  });

  const limited = await earlier(stops({}));
  const draft = await limited.draft("walks", live.id);
  assert(draft && Array.isArray(draft.data.body));
  const [bench, kiosk] = draft.data.body;
  expect(draft.data).toMatchObject({
    route: { start: "Quay" },
    body: [{ data: { name: "Bench" } }, {}],
  });
  expect(JSON.stringify(draft)).not.toContain("Shade");
  const { route: _route, ...rest } = draft.data;
  const body = [
    kiosk,
    { type: "stop", data: { name: "Gate" } },
    { ...bench, data: { name: "Old bench" } },
  ];
  await saved(
    limited.publish(
      "walks",
      await saved(limited.save("walks", { ...draft, data: { ...rest, body } })),
    ),
  );
  const again = await renamed.draft("walks", live.id);
  const expected = {
    route: { tip: "Steep" },
    body: [
      { data: { name: "Kiosk", tip: "Tea" } },
      { data: { name: "Gate" } },
      { data: { name: "Old bench", tip: "Shade" } },
    ],
  };
  expect(again?.data).toMatchObject(expected);
  expect(again?.live?.data).toMatchObject(expected);
});

it("stops a release that would lose a value inside a block, wherever it is stored", async () => {
  const site = await walks(stops({ note: text }));
  const data = { title: "Pier", body: [{ type: "stop", data: { note: "Shade" } }] };
  const draft = await saved(site.save("walks", { locale: "en", data }));
  const reason =
    'walks.body.stop.note disappeared. Records with a value: 1. If you renamed the field, set key: "note"';
  await expect(walks(stops({}))).rejects.toThrow(reason);
  const live = await saved(site.publish("walks", draft));
  await saved(site.save("walks", { ...live, data: { title: "Pier" } }));
  await expect(walks(stops({}))).rejects.toThrow(reason);
  await expect(walks(stops({ note: number }))).rejects.toThrow(
    "walks.body no longer accepts every stored value. Records affected: 1.",
  );
  await earlier(stops({}));
  await expect(walks(stops({}))).rejects.toThrow(reason);
});

it("applies a scheduled value inside a group that a rollback hides before it is due", async () => {
  const full = await walks(stops({ note: text }));
  const first = { title: "Pier", route: { start: "Quay", note: "Steep" } };
  const live = await publishNew(full, "walks", first);
  const next = { title: "Pier", route: { start: "Quay", note: "Resurfaced" } };
  const edit = await saved(full.save("walks", { ...live, data: next }));
  const at = Date.now() + 60_000;
  await saved(full.schedule("walks", { ...edit, at }));
  const limited = await earlier(stops({}));
  vi.setSystemTime(at);
  await limited.minute();
  expect((await full.get("walks", live.id))?.data).toMatchObject(next);
});

it("keeps published pages when the site changes its languages", async () => {
  const collections = { walks: { fields: { title } } };
  const site = await walks({ title });
  const pier = await publishNew(site, "walks", { title: "Pier" });
  const french = { defaultLocale: "fr", live: site.options };
  await expect(open(collections, french)).rejects.toThrow(
    'The default language cannot change from "en" to "fr" yet. Published entries without a "fr" version: 1.',
  );
  const draft = await site.draft("walks", pier.id, "fr");
  assert(draft);
  const quai = await saved(site.save("walks", { ...draft, data: { title: "Quai" } }));
  await saved(site.publish("walks", quai));
  const translated = await open(collections, french);
  expect((await translated.list("walks")).items).toMatchObject([{ data: { title: "Quai" } }]);
  await expect(open(collections, { ...french, locales: ["fr"] })).rejects.toThrow(
    'The site no longer has the language "en". Published translations in it: 1.',
  );
  const english = await translated.draft("walks", pier.id);
  assert(english);
  await saved(translated.withdraw("walks", english));
  await open(collections, { ...french, locales: ["fr"] });
});

const leaders = { fields: { title } };
const guided = (guide: Fields[string], hides = false) =>
  open({ leaders, walks: { fields: { title, guide } } }, { hides });
const one = { type: "reference", collection: "leaders" } as const;

it.each([
  { from: one, to: text, reason: "a reference to leaders and cannot hold text values" },
  { from: text, to: one, reason: "text values and cannot hold a reference to leaders" },
  { from: one, to: { ...one, many: true }, reason: "cannot hold references to leaders" },
])("refuses to store $reason under one key, even without values", async ({ from, to, reason }) => {
  await guided(from);
  for (const hides of [false, true]) await expect(guided(to, hides)).rejects.toThrow(reason);
  const kept = await guided({ ...to, key: "guide2" });
  const lee = await publishNew(kept, "leaders", { title: "Lee" });
  const guide = to.type === "text" ? "Lee" : "many" in to ? [lee.id] : lee.id;
  expect((await publishNew(kept, "walks", { title: "Pier", guide })).data).toMatchObject({ guide });
});

it("asks staff to cancel a schedule before its language goes", async () => {
  const site = await walks({ title });
  const pier = await publishNew(site, "walks", { title: "Pier" });
  const draft = await site.draft("walks", pier.id, "fr");
  assert(draft);
  const quai = await saved(site.save("walks", { ...draft, data: { title: "Quai" } }));
  const scheduled = await saved(site.schedule("walks", { ...quai, at: Date.now() + 60_000 }));
  const collections = { walks: { fields: { title } } };
  const english = { locales: ["en"] };
  await expect(open(collections, english)).rejects.toThrow(
    'The site no longer has the language "fr". Scheduled publications in it: 1. Cancel them first, or keep the language.',
  );
  await saved(site.cancel("walks", scheduled));
  await open(collections, english);
});

const status = {
  type: "select",
  options: ["open", "full"],
  required: true,
  default: "open",
} as const;

it("finds an entry by its default when an older release or an earlier schedule published it", async () => {
  const older = await walks({ title });
  const at = Date.now() + 60_000;
  const planned = await saved(older.save("walks", { locale: "en", data: { title: "Pier" } }));
  await saved(older.schedule("walks", { ...planned, at }));
  const next = await walks({ title, status });
  const late = await publishNew(older, "walks", { title: "Quay" });
  vi.setSystemTime(at);
  await next.minute();
  const page = await next.list("walks", { where: { status: "open" } });
  expect(page.items.map(({ id }) => id).sort()).toEqual([planned.id, late.id].sort());
});

it("cancels a schedule that lacks a value the site now requires, and says why", async () => {
  const older = await walks({ title });
  const at = Date.now() + 60_000;
  const planned = await saved(older.save("walks", { locale: "en", data: { title: "Pier" } }));
  await saved(older.schedule("walks", { ...planned, at }));
  const next = await walks({ title, distance: { ...number, required: true } });
  vi.setSystemTime(at);
  await next.minute();
  expect(await next.get("walks", planned.id)).toBeNull();
  const history = await next.history("walks", planned.id);
  expect(history).toContainEqual(
    expect.objectContaining({ action: "cancel", problems: { distance: "required" } }),
  );
  expect((await next.draft("walks", planned.id))?.scheduledAt).toBeNull();
});

async function translate(site: Site, id: string) {
  const draft = await site.draft("walks", id, "fr");
  assert(draft);
  return saved(site.save("walks", { ...draft, data: { ...draft.data, title: "Jetée" } }));
}

it("fills a default into what staff scheduled before the site required the field", async () => {
  const at = Date.now() + 60_000;
  const fields = { title, note: text, distance: number };
  const older = await walks(fields);
  const english = await saved(older.save("walks", { locale: "en", data: { title: "Pier" } }));
  await saved(older.schedule("walks", { ...english, at }));
  const french = await translate(older, english.id);
  await saved(older.schedule("walks", { ...french, at: at + 60_000 }));

  const required = { ...fields, note: { ...text, required: true, default: "x" } } as const;
  const next = await walks({ ...required, route: { ...text, required: true, default: "coast" } });
  vi.setSystemTime(at);
  await next.minute();
  const shown = { title: "Pier", note: "x", route: "coast" };
  expect((await next.get("walks", english.id))?.data).toEqual(shown);
  // The other language was approved with the same values, so its schedule stands.
  expect((await next.draft("walks", english.id, "fr"))?.scheduledAt).toBe(at + 60_000);

  // It was published with the defaults of that time, so a later change does not reach it.
  const later = { ...text, required: true, default: "y" } as const;
  const last = await walks({ ...fields, note: later, route: later });
  expect((await last.get("walks", english.id))?.data).toEqual(shown);
});

it("publishes a schedule with a hidden field that an abandoned release requires", async () => {
  const at = Date.now() + 60_000;
  const newer = await walks({ title, note: text });
  const draft = await saved(newer.save("walks", { locale: "en", data: { title: "Pier" } }));
  await saved(newer.schedule("walks", { ...draft, at }));
  const live = await walks({ title }, [], true);
  await open(
    { walks: { fields: { title, note: { ...text, required: true } } } },
    { abandoned: true },
  );
  vi.setSystemTime(at);
  await live.minute();
  expect((await live.get("walks", draft.id))?.data).toEqual({ title: "Pier" });
});

it("adds no history to other languages for a default that is not stored yet", async () => {
  const older = await walks({ title });
  const english = await publishNew(older, "walks", { title: "Pier" });
  await saved(older.publish("walks", await translate(older, english.id)));
  const before = await older.history("walks", english.id, "fr");
  const preset = { ...text, required: true, default: "x" } as const;
  const next = await open({ walks: { fields: { title, note: preset } } }, { abandoned: true });
  const draft = await next.draft("walks", english.id);
  assert(draft);
  await saved(next.publish("walks", draft));
  expect(await next.history("walks", english.id, "fr")).toEqual(before);
});

it("compares the default language with the release visitors see, not one that never went live", async () => {
  const collections = { walks: { fields: { title } } };
  const site = await open(collections);
  const pier = await publishNew(site, "walks", { title: "Pier" });
  const draft = await site.draft("walks", pier.id, "fr");
  assert(draft);
  const quai = await saved(site.save("walks", { ...draft, data: { title: "Quai" } }));
  await saved(site.publish("walks", quai));
  await open(collections, { defaultLocale: "fr", live: site.options });
  await publishNew(site, "walks", { title: "Quay" });
  await expect(open(collections, { defaultLocale: "fr", live: site.options })).rejects.toThrow(
    'Published entries without a "fr" version: 1.',
  );
});

it("checks drafted groups in pages, and only when their fields change", async () => {
  const site = await walks(stops({}));
  const data = { title: "Pier", route: { start: "Quay" } };
  for (let index = 0; index < 12; index++) await saved(site.save("walks", { locale: "en", data }));
  const db = env.DB;
  await db
    .prepare(`WITH RECURSIVE copies(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM copies WHERE n < 1200)
      INSERT INTO content_entries SELECT 'copy' || n, collection, shared, 'copy' || n, updated_at, NULL
      FROM copies, (SELECT * FROM content_entries LIMIT 1)`)
    .run();
  const largest = async (fields: Fields) => {
    let most = 0;
    const watched = watch((rows) => (most = Math.max(most, rows)));
    await open({ walks: { fields } }, { db: watched });
    return most;
  };
  expect(await largest({ ...stops({}), extra: text })).toBeLessThan(20);
  const changed = await largest({ ...stops({ note: text }), extra: text });
  expect(changed).toBeGreaterThan(20);
  expect(changed).toBeLessThanOrEqual(500);
});

it("refuses to share a field while only live pages hold its translations", async () => {
  const site = await walks({ title, note: { ...text, localized: true } });
  const live = await publishNew(site, "walks", { title: "Pier", note: "Low tide" });
  await saved(site.save("walks", { ...live, data: { title: "Pier" } }));
  await expect(walks({ title, note: text })).rejects.toThrow(
    "walks.note cannot stop having translations. Entries with a value: 1.",
  );
});

it("restores a removed block with the parts that a rollback hides", async () => {
  const full = await walks(stops({ note: text }));
  const body = [{ type: "stop", data: { name: "Bench", note: "Shade" } }];
  const first = await saved(full.save("walks", { locale: "en", data: { title: "Pier", body } }));
  const limited = await earlier(stops({}));
  const current = await limited.draft("walks", first.id);
  assert(current);
  const emptied = await saved(limited.save("walks", { ...current, data: { title: "Pier" } }));
  const [, original] = await limited.history("walks", first.id);
  assert(original);
  await saved(limited.restore("walks", { ...emptied, revision: original.id }));
  const again = await walks(stops({ note: text }));
  expect((await again.draft("walks", first.id))?.data).toMatchObject({ body });
});
