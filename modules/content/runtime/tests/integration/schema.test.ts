import type { Change, Collection, Fields } from "@repo/content-contract";
import { env } from "cloudflare:workers";
import { afterEach, assert, expect, it, vi } from "vitest";

import { makeContent } from "../../src/index.ts";

const title = { type: "text", localized: true, required: true } as const;
const actor = "publisher";

afterEach(() => vi.useRealTimers());

function open(fields: Fields, indexes?: NonNullable<Collection["indexes"]>) {
  return makeContent(env.DB, {
    id: "content",
    defaultLocale: "en",
    locales: ["en", "fr"],
    collections: { walks: { publishing: true, fields, indexes: indexes ?? [] } },
  });
}

async function saved(change: Promise<Change>) {
  const result = await change;
  assert(result.status === "saved", JSON.stringify(result));
  return result.draft;
}

it("uses each build's name for the same draft, live value, history and index", async () => {
  const point = { type: "text", localized: true, required: true } as const;
  const original = open({ meetingPoint: point }, [["meetingPoint"]]);
  await original.initialize();
  const draft = await saved(
    original.save("walks", { locale: "en", data: { meetingPoint: "Clock tower" } }, actor),
  );
  const live = await saved(original.publish("walks", draft, actor));
  assert(live.live);
  const renamed = open({ startLocation: { ...point, key: "meetingPoint" } }, [["startLocation"]]);
  await renamed.initialize();
  const current = await renamed.draft("walks", live.id, "en");
  assert(current);
  expect(current.data).toEqual({ startLocation: "Clock tower" });
  expect(current.live).toEqual({ ...live.live, data: { startLocation: "Clock tower" } });
  expect(await renamed.publish("walks", live, actor)).toEqual({ status: "conflict" });
  const data = { startLocation: "Pier" };
  const edited = await saved(renamed.save("walks", { ...current, data }, actor));
  const search = await renamed.drafts("walks", { locale: "en", q: "Pier" });
  expect(search.items).toEqual([edited]);
  const grant = await renamed.issuePreview("walks", edited);
  assert(grant);
  expect((await renamed.preview(grant.token))?.data).toEqual(data);
  expect((await original.get("walks", live.id, {}))?.data).toEqual({ meetingPoint: "Clock tower" });
  const published = await saved(renamed.publish("walks", edited, actor));
  const page = await renamed.list("walks", { where: data, orderBy: { startLocation: "asc" } });
  expect(page.items).toEqual([published.live]);
  expect(
    (await original.list("walks", { where: { meetingPoint: "Pier" } })).items[0]?.data,
  ).toEqual({ meetingPoint: "Pier" });
  const history = await renamed.history("walks", live.id, "en");
  expect(history.at(-1)?.data).toEqual({ startLocation: "Clock tower" });
  const restored = await saved(
    renamed.restore("walks", { ...published, revision: live.live.revision }, actor),
  );
  expect(restored.data).toEqual({ startLocation: "Clock tower" });
  expect((await original.draft("walks", live.id, "en"))?.data).toEqual({
    meetingPoint: "Clock tower",
  });
});

it("publishes a reviewed snapshot after a rename and keeps a reused name independent", async () => {
  const original = open({ title, meetingPoint: { type: "text" } });
  await original.initialize();
  const first = await saved(
    original.save(
      "walks",
      {
        locale: "en",
        data: { title: "Harbour", meetingPoint: "Clock tower" },
      },
      actor,
    ),
  );
  const at = Date.now() + 60_000;
  await saved(original.schedule("walks", { ...first, at }, actor));
  const renamed = open({
    title,
    startLocation: { type: "text", key: "meetingPoint" },
    meetingPoint: { type: "text", key: "assemblyArea" },
  });
  await renamed.initialize();
  const current = await renamed.draft("walks", first.id, "en");
  assert(current);
  const data = { title: "Harbour", startLocation: "Pier", meetingPoint: "Park" };
  await saved(renamed.save("walks", { ...current, data }, actor));
  vi.setSystemTime(at);
  await renamed.drain(async () => true);
  const reviewed = await renamed.draft("walks", first.id, "en");
  assert(reviewed);
  expect(reviewed.live?.data).toEqual({ title: "Harbour", startLocation: "Clock tower" });
  expect(reviewed.data).toEqual(data);
  await saved(renamed.publish("walks", reviewed, actor));
  const earlier = await original.draft("walks", first.id, "en");
  assert(earlier);
  expect(earlier.data).toEqual({ title: "Harbour", meetingPoint: "Pier" });
  const cleared = await saved(
    original.save("walks", { ...earlier, data: { title: "Loop" } }, actor),
  );
  await saved(original.publish("walks", cleared, actor));
  expect((await renamed.get("walks", first.id, {}))?.data).toEqual({
    title: "Loop",
    meetingPoint: "Park",
  });
});

it("keeps uniqueness on the stored field and reports violations under the editor's name", async () => {
  const original = open({ slug: { type: "text", unique: true } });
  await original.initialize();
  const first = await saved(
    original.save("walks", { locale: "en", data: { slug: "loop" } }, actor),
  );
  await saved(original.publish("walks", first, actor));
  await expect(open({ path: { type: "text", key: "slug" } }).initialize()).rejects.toThrow(
    /uniqueness|constraints/u,
  );
  const renamed = open({ path: { type: "text", unique: true, key: "slug" } });
  await renamed.initialize();
  const second = await saved(
    renamed.save("walks", { locale: "en", data: { path: "loop" } }, actor),
  );
  expect(await renamed.publish("walks", second, actor)).toEqual({
    status: "invalid",
    errors: { path: "unique" },
  });
  expect(await renamed.get("walks", second.id, {})).toBeNull();
});

it("requires a new review when the same field names refer to different values", async () => {
  const original = open({ start: { type: "text" }, end: { type: "text" } });
  await original.initialize();
  const first = await saved(
    original.save(
      "walks",
      {
        locale: "en",
        data: { start: "Pier", end: "Cove" },
      },
      actor,
    ),
  );
  const reverse = open({
    start: { type: "text", key: "end" },
    end: { type: "text", key: "start" },
  });
  await reverse.initialize();
  expect(await reverse.publish("walks", first, actor)).toEqual({ status: "conflict" });
  expect((await reverse.draft("walks", first.id, "en"))?.data).toEqual({
    start: "Cove",
    end: "Pier",
  });
});

it("requires a fresh review when an indexed field appears without changing the stored draft", async () => {
  const original = open({ title });
  await original.initialize();
  const first = await saved(
    original.save("walks", { locale: "en", data: { title: "Pier" } }, actor),
  );
  const live = await saved(original.publish("walks", first, actor));
  const next = open(
    { distance: { type: "number" }, title: { ...title, label: "Name", multiline: true } },
    [["distance"]],
  );
  await next.initialize();
  await next.initialize();
  const current = await next.draft("walks", first.id, "en");
  assert(current);
  expect(current.data).toEqual(live.data);
  expect(current.updatedAt).toBe(live.updatedAt);
  expect(current.live).toEqual(live.live);
  expect(await next.publish("walks", live, actor)).toEqual({ status: "conflict" });
  expect(await next.save("walks", { ...live, data: { title: "Quay" } }, actor)).toEqual({
    status: "conflict",
  });
  const query = { where: { distance: 5 } };
  expect((await next.list("walks", query)).items).toEqual([]);
  const edit = await saved(
    next.save("walks", { ...current, data: { ...current.data, distance: 5 } }, actor),
  );
  expect(await next.get("walks", first.id, {})).toEqual(live.live);
  const reordered = open({ title, distance: { type: "number" } });
  await reordered.initialize();
  const published = await saved(reordered.publish("walks", edit, actor));
  expect((await next.list("walks", query)).items).toEqual([published.live]);
});

it("keeps hidden shared and translated draft values separate from their published values", async () => {
  const full = open({
    title,
    distance: { type: "number" },
    note: { type: "text", localized: true },
  });
  await full.initialize();
  const data = { title: "Pier", distance: 5, note: "Live note" };
  const first = await saved(full.save("walks", { locale: "en", data }, actor));
  const live = await saved(full.publish("walks", first, actor));
  const pending = { title: "Pier", distance: 9, note: "Draft note" };
  const draft = await saved(full.save("walks", { ...live, data: pending }, actor));
  const limited = open({ title });
  await limited.initialize();
  const visible = { title: "Pier" };
  expect((await limited.get("walks", draft.id, {}))?.data).toEqual(visible);
  const current = await limited.draft("walks", draft.id, "en");
  assert(current);
  expect(current.data).toEqual(visible);
  expect(await full.save("walks", { ...current, data: { title: "Harbour" } }, actor)).toEqual({
    status: "conflict",
  });
  expect(await full.publish("walks", current, actor)).toEqual({ status: "conflict" });
  expect((await limited.drafts("walks", { locale: "en", q: "Draft note" })).items).toEqual([]);
  expect((await limited.history("walks", draft.id, "en"))[0]?.data).toEqual(visible);
  const grant = await limited.issuePreview("walks", current);
  assert(grant);
  expect((await limited.preview(grant.token))?.data).toEqual(visible);
  const beforeRestore = await limited.issuePreview("walks", current);
  assert(beforeRestore);
  expect(await full.preview(beforeRestore.token)).toBeNull();
  const edit = await saved(
    limited.save("walks", { ...current, data: { title: "Harbour" } }, actor),
  );
  await saved(limited.publish("walks", edit, actor));

  await full.initialize();
  const restored = await full.draft("walks", draft.id, "en");
  expect(restored?.data).toEqual({ ...pending, title: "Harbour" });
  expect(restored?.live?.data).toEqual({ ...data, title: "Harbour" });
  expect((await full.list("walks", { where: { distance: 5 } })).items).toEqual([restored?.live]);
});

it("rejects changes to field meaning and new requirements before replacing a working definition", async () => {
  const original = open({ title, distance: { type: "number" } });
  await original.initialize();
  const first = await saved(
    original.save("walks", { locale: "en", data: { title: "Pier" } }, actor),
  );
  for (const fields of [
    { title: { ...title, type: "datetime" } },
    { title: { ...title, localized: false } },
    { title: { ...title, unique: true } },
    { title, distance: { type: "boolean" } },
    { title, distance: { type: "number", required: true } },
    { title, startsAt: { type: "datetime", required: true } },
  ] satisfies Fields[]) {
    await expect(open(fields).initialize()).rejects.toThrow(/walks\..*--fresh/u);
  }
  const published = await saved(original.publish("walks", first, actor));
  expect(published.live?.data).toEqual({ title: "Pier" });
});

it("adopts older content only when both the saved translations and live values match", async () => {
  const setup = [
    "CREATE TABLE content_entries(id TEXT PRIMARY KEY, collection TEXT NOT NULL, shared TEXT NOT NULL, version TEXT NOT NULL UNIQUE, updated_at INTEGER NOT NULL) STRICT",
    "CREATE TABLE content_translations(id TEXT NOT NULL, locale TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(id,locale)) STRICT",
    "CREATE TABLE content_revisions(revision TEXT PRIMARY KEY, id TEXT NOT NULL, locale TEXT NOT NULL, action TEXT NOT NULL, actor TEXT NOT NULL, data TEXT NOT NULL, created_at INTEGER NOT NULL) STRICT",
    "CREATE TABLE content_live_77616c6b73(id TEXT NOT NULL, locale TEXT NOT NULL, revision TEXT NOT NULL, data TEXT NOT NULL, withdrawn INTEGER NOT NULL, f_7469746c65 TEXT, PRIMARY KEY(id,locale)) STRICT",
    "INSERT INTO content_entries VALUES ('one', 'walks', '{}', 'v1', 10)",
    `INSERT INTO content_translations VALUES ('one','en','{"title":"New pier"}')`,
    `INSERT INTO content_revisions VALUES ('first','one','en','publish','editor','{"title":"Pier"}',9)`,
    `INSERT INTO content_live_77616c6b73 VALUES ('one','en','first','{"title":"Pier"}',0,'Pier')`,
  ];
  await env.DB.batch(setup.map((statement) => env.DB.prepare(statement)));
  for (const field of [
    { type: "number", localized: true },
    { type: "datetime", localized: true },
    { type: "reference", collection: "walks", localized: true },
    { type: "text" },
    { ...title, unique: true },
  ] as const) {
    await expect(open({ title: field }).initialize()).rejects.toThrow(/walks\.title/u);
  }
  const upgraded = open({ title, estimate: { type: "number" } });
  await upgraded.initialize();
  const draft = await upgraded.draft("walks", "one", "en");
  assert(draft);
  expect(draft.data).toEqual({ title: "New pier" });
  expect(draft.live?.data).toEqual({ title: "Pier" });
  const edited = await saved(
    upgraded.save("walks", { ...draft, data: { ...draft.data, estimate: 12 } }, actor),
  );
  const published = await saved(upgraded.publish("walks", edited, actor));
  expect(published.live?.data).toEqual({ title: "New pier", estimate: 12 });
});

it("counts hidden and system columns against the D1 limit", async () => {
  function phase(prefix: string, count: number) {
    return open(
      Object.fromEntries(
        Array.from({ length: count }, (_, index) => [prefix + index, { type: "number" }]),
      ),
    );
  }
  const first = phase("original", 80);
  await first.initialize();
  const initial = await saved(
    first.save("walks", { locale: "en", data: { original0: 10 } }, actor),
  );
  const previous = await saved(first.publish("walks", initial, actor));
  const last = phase("added", 15);
  await last.initialize();
  const renamed = open({ distance: { type: "number", key: "original0" } }, [["distance"]]);
  await renamed.initialize();
  expect((await renamed.get("walks", previous.id, {}))?.data).toEqual({ distance: 10 });
  await expect(phase("overflow", 1).initialize()).rejects.toThrow(/walks.*100/u);
  const current = await last.draft("walks", previous.id, "en");
  assert(current);
  const draft = await saved(last.save("walks", { ...current, data: { added0: 6 } }, actor));
  const live = await saved(last.publish("walks", draft, actor));
  expect(live.live?.data).toEqual({ added0: 6 });
  expect((await first.get("walks", draft.id, {}))?.data).toEqual({ original0: 10 });
});

it("remembers the shape of hidden references and grouped fields", async () => {
  const route = {
    type: "group",
    fields: { name: { type: "text" }, length: { type: "number" } },
  } as const;
  const related = { type: "reference", collection: "walks", many: true } as const;
  await open({ title, route, related }).initialize();
  await open({ title }).initialize();
  await expect(open({ title, related: { ...related, many: false } }).initialize()).rejects.toThrow(
    /walks\.related/u,
  );
  await expect(
    open({
      title,
      route: { type: "group", fields: { name: { type: "text" }, length: { type: "boolean" } } },
    }).initialize(),
  ).rejects.toThrow(/walks\.route/u);
  const reordered = open({
    title,
    related,
    route: {
      type: "group",
      fields: {
        length: { type: "number", label: "Length" },
        name: { type: "text", multiline: true },
      },
    },
  });
  await reordered.initialize();
  const draft = await saved(
    reordered.save("walks", { locale: "en", data: { title: "Pier", route: { length: 6 } } }, actor),
  );
  expect(draft.data.route).toEqual({ length: 6 });
});

it("a new translation inherits only the live value of a hidden shared field", async () => {
  const full = open({
    title,
    distance: { type: "number" },
    note: { type: "text", localized: true },
  });
  await full.initialize();
  const first = await saved(
    full.save(
      "walks",
      {
        locale: "en",
        data: { title: "Pier", distance: 5, note: "English only" },
      },
      actor,
    ),
  );
  const live = await saved(full.publish("walks", first, actor));
  await saved(full.save("walks", { ...live, data: { ...live.data, distance: 9 } }, actor));

  const limited = open({ title });
  await limited.initialize();
  const french = await limited.draft("walks", first.id, "fr");
  assert(french);
  const edit = await saved(limited.save("walks", { ...french, data: { title: "Quai" } }, actor));
  await saved(limited.publish("walks", edit, actor));

  await full.initialize();
  const restored = await full.draft("walks", first.id, "fr");
  expect(restored?.data).toEqual({ title: "Quai", distance: 9 });
  expect(restored?.live?.data).toEqual({ title: "Quai", distance: 5 });
});

it("keeps a French schedule when an English edit reorders an unchanged group", async () => {
  const name = { type: "text" } as const;
  const length = { type: "number" } as const;
  const original = open({ title, route: { type: "group", fields: { name, length } } });
  await original.initialize();
  const route = { name: "Shore", length: 6 };
  const first = await saved(
    original.save("walks", { locale: "fr", data: { title: "Quai", route } }, actor),
  );
  const at = Date.now() + 600_000;
  await saved(original.schedule("walks", { ...first, at }, actor));
  const reordered = open({ title, route: { type: "group", fields: { length, name } } });
  await reordered.initialize();
  const english = await reordered.draft("walks", first.id, "en");
  assert(english);
  const edited = await saved(
    reordered.save(
      "walks",
      {
        ...english,
        data: { title: "Pier", route: { length: 6, name: "Shore" } },
      },
      actor,
    ),
  );
  await saved(reordered.publish("walks", edited, actor));
  expect((await original.draft("walks", first.id, "fr"))?.scheduledAt).toBe(at);
});

it("preserves the locale scope of a legacy unique field before the first slug is used", async () => {
  const slug = { type: "text", unique: true, localized: true } as const;
  const original = open({ title, slug });
  await original.initialize();
  await env.DB.prepare("DROP TABLE collection_fields").run();
  await expect(open({ title, slug: { ...slug, localized: false } }).initialize()).rejects.toThrow(
    /walks\.slug/u,
  );
  await original.initialize();
});

it.each([
  { offset: -1, upgrade: false },
  { offset: 1, upgrade: false },
  { offset: -1, upgrade: true },
  { offset: 1, upgrade: true },
])(
  "publishes a correction and a translated title at offset $offset with upgrade $upgrade",
  async ({ offset, upgrade }) => {
    const full = open({ title, distance: { type: "number" } });
    await full.initialize();
    const first = await saved(
      full.save("walks", { locale: "en", data: { title: "Pier", distance: 5 } }, actor),
    );
    const live = await saved(full.publish("walks", first, actor));
    const edit = await saved(
      full.save("walks", { ...live, data: { title: "Pier", distance: 8 } }, actor),
    );
    const at = Date.now() + 120_000;
    await saved(full.schedule("walks", { ...edit, at }, actor));
    const limited = open({ title });
    await limited.initialize();
    const translation = await limited.draft("walks", live.id, "fr");
    assert(translation);
    const french = await saved(
      limited.save("walks", { ...translation, data: { title: "Quai" } }, actor),
    );
    await saved(limited.schedule("walks", { ...french, at: at + offset * 60_000 }, actor));
    if (upgrade) {
      await env.DB.prepare("ALTER TABLE content_schedule DROP COLUMN reviewed").run();
      await limited.initialize();
    }
    vi.setSystemTime(at + 60_000);
    await limited.drain(async () => true);
    expect((await full.get("walks", live.id, { locale: "fr" }))?.data).toEqual({
      title: "Quai",
      distance: 8,
    });
  },
);

it.each(["before", "after"])(
  "keeps a scheduled translation if a shared field appears %s the Runtime upgrade",
  async (when) => {
    const original = open({ title });
    await original.initialize();
    const french = await saved(
      original.save("walks", { locale: "fr", data: { title: "Quai" } }, actor),
    );
    const at = Date.now() + 60_000;
    await saved(original.schedule("walks", { ...french, at }, actor));
    const next = open({ title, distance: { type: "number" } });
    if (when === "before") await next.initialize();
    await env.DB.prepare("ALTER TABLE content_schedule DROP COLUMN reviewed").run();
    if (when === "after") await original.initialize();
    await next.initialize();
    const english = await next.draft("walks", french.id, "en");
    assert(english);
    const edit = await saved(
      next.save("walks", { ...english, data: { title: "Pier", distance: 8 } }, actor),
    );
    await saved(next.publish("walks", edit, actor));
    vi.setSystemTime(at);
    await next.drain(async () => true);
    expect((await next.get("walks", french.id, { locale: "fr" }))?.data).toEqual({
      title: "Quai",
      distance: 8,
    });
  },
);

it("restoring a cancellation or withdrawal recovers hidden draft values", async () => {
  const full = open({
    title,
    length: { type: "number" },
    notes: { type: "text", localized: true },
  });
  await full.initialize();
  const data = { title: "Pier", length: 6, notes: "Low tide" };
  const first = await saved(full.save("walks", { locale: "en", data }, actor));
  const live = await saved(full.publish("walks", first, actor));
  await saved(full.schedule("walks", { ...live, at: Date.now() + 600_000 }, actor));
  const limited = open({ title });
  await limited.initialize();
  const current = await limited.draft("walks", first.id, "en");
  assert(current);
  const canceled = await saved(limited.cancel("walks", current, actor));
  await saved(limited.withdraw("walks", canceled, actor));
  await full.initialize();
  const history = await full.history("walks", first.id, "en");
  for (const action of ["cancel", "withdraw"]) {
    const revision = history.find((item) => item.action === action);
    assert(revision);
    const draft = await full.draft("walks", first.id, "en");
    assert(draft);
    const restored = await saved(full.restore("walks", { ...draft, revision: revision.id }, actor));
    expect(restored.data).toEqual(data);
  }
});

it.each([
  { change: "correction", shared: { distance: 8 }, local: { note: "Meet by the ferry" } },
  { change: "removal", shared: {}, local: {} },
  { change: "removal across an upgrade", shared: {}, local: {} },
])(
  "applies a scheduled $change to hidden fields across live translations",
  async ({ change, shared, local }) => {
    const full = open({
      title,
      distance: { type: "number" },
      note: { type: "text", localized: true },
    });
    await full.initialize();
    const first = await saved(
      full.save(
        "walks",
        { locale: "en", data: { title: "Pier", distance: 5, note: "Old" } },
        actor,
      ),
    );
    const { id } = await saved(full.publish("walks", first, actor));
    const french = await full.draft("walks", id, "fr");
    assert(french);
    const translated = { title: "Quai", distance: 5, note: "Sur le quai" };
    const edit = await saved(full.save("walks", { ...french, data: translated }, actor));
    const live = await saved(full.publish("walks", edit, actor));
    const at = Date.now() + 60_000;
    await saved(full.schedule("walks", { ...live, at: at + 60_000 }, actor));

    const english = await full.draft("walks", id, "en");
    assert(english);
    const reviewed = { title: "Harbour", ...shared, ...local };
    const ready = await saved(full.save("walks", { ...english, data: reviewed }, actor));
    const scheduled = await saved(full.schedule("walks", { ...ready, at }, actor));
    const pending = { title: "Unfinished", distance: 12, note: "Private" };
    await saved(full.save("walks", { ...scheduled, data: pending }, actor));
    if (change === "removal across an upgrade")
      await env.DB.prepare("ALTER TABLE content_schedule DROP COLUMN reviewed").run();

    const limited = open({ title });
    await limited.initialize();
    vi.setSystemTime(at);
    await limited.drain(async () => true);
    expect((await limited.get("walks", id, {}))?.data).toEqual({ title: "Harbour" });
    const published = await full.draft("walks", id, "en");
    expect(published?.data).toEqual(pending);
    expect(published?.live?.data).toEqual(reviewed);
    expect(published?.scheduledAt).toBeNull();
    const peer = await full.draft("walks", id, "fr");
    expect(peer?.data).toEqual({ ...translated, distance: 12 });
    expect(peer?.live?.data).toEqual({ title: "Quai", note: "Sur le quai", ...shared });
    expect(peer?.scheduledAt).toBeNull();
  },
);
