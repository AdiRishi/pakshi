import type { Change, ContentConfig, Values } from "@repo/content-contract";
import { env } from "cloudflare:workers";
import { assert, expect, it, vi } from "vitest";

import {
  backfillReferences,
  type InvokeReferenceTransform,
  type ReferenceBackfill,
} from "../../src/backfill.ts";
import { makeContent } from "../../src/index.ts";

const fields = {
  title: { type: "text", localized: true },
  guide: { type: "group", fields: { name: { type: "text" } } },
} as const;
const original: ContentConfig = {
  id: "content",
  locales: ["en", "fr"],
  defaultLocale: "en",
  collections: { walks: { publishing: true, fields } },
};
const config: ContentConfig = {
  ...original,
  collections: {
    walks: {
      publishing: true,
      fields: { ...fields, leader: { type: "reference", collection: "leaders" } },
    },
    leaders: { publishing: true, fields: { name: { type: "text" }, alias: { type: "text" } } },
  },
};
const job: ReferenceBackfill = {
  id: "walk-leaders",
  revision: "december",
  collection: "walks",
  source: "guide",
  reference: "leader",
  match: "name",
};
const content = makeContent(env.DB, config);
const invoke: InvokeReferenceTransform = (revision, batch) => {
  if (revision !== "december") throw new Error("Wrong Worker version");
  return env.TRANSFORM.transform(batch);
};

async function saved(change: Promise<Change>) {
  const result = await change;
  assert(result.status === "saved", JSON.stringify(result));
  return result.draft;
}

function create(collection: string, data: Values) {
  return saved(content.save(collection, { locale: "en", data }, "editor"));
}

it("upgrades structured draft values through a separate Worker without releasing unpublished changes", async () => {
  const old = makeContent(env.DB, original);
  await old.initialize();
  const initial = await saved(
    old.save(
      "walks",
      {
        locale: "en",
        data: { title: "Harbour Loop", guide: { name: "Sam" } },
      },
      "editor",
    ),
  );
  const live = await saved(old.publish("walks", initial, "publisher"));
  const at = Date.now() + 60_000;
  const scheduled = await saved(old.schedule("walks", { ...live, at }, "publisher"));
  const draft = await saved(
    old.save(
      "walks",
      {
        ...scheduled,
        data: { title: "Pending title", guide: { name: " Jo " } },
      },
      "editor",
    ),
  );

  await content.initialize();
  const leader = await create("leaders", { name: "Jo" });
  await backfillReferences(env.DB, config, job, invoke);
  const updated = await content.draft("walks", draft.id, "en");
  assert(updated);
  expect(updated.version).not.toBe(draft.version);
  expect(updated.data).toEqual({ ...draft.data, leader: leader.id });
  expect(updated.scheduledAt).toBe(at);
  expect((await content.draft("walks", draft.id, "fr"))?.data.leader).toBe(leader.id);
  expect(await old.get("walks", draft.id, {})).toEqual(live.live);
  expect((await content.get("walks", draft.id, {}))?.data.leaderId).toBeNull();
  expect(await old.save("walks", draft, "editor")).toEqual({ status: "conflict" });
  expect(await backfillReferences(env.DB, config, job, invoke)).toEqual({ status: "complete" });
  expect((await content.history("walks", draft.id, "en")).map(({ actor }) => actor)).toEqual([
    "migration:walk-leaders",
    "editor",
    "publisher",
    "publisher",
    "editor",
  ]);
});

it("leaves a competing edit intact and transforms its new version on the next batch", async () => {
  await content.initialize();
  await create("leaders", { name: "Jo" });
  const leader = await create("leaders", { name: "Hana" });
  const walk = await create("walks", { guide: { name: "Jo" } });
  const changed = { title: "Corrected", guide: { name: "Hana" } };
  const progress = await backfillReferences(env.DB, config, job, async (revision, batch) => {
    const response = await invoke(revision, batch);
    await saved(content.save("walks", { ...walk, data: changed }, "coordinator"));
    return response;
  });
  expect(progress.status).toBe("pending");
  expect((await content.draft("walks", walk.id, "en"))?.data).toEqual(changed);
  await backfillReferences(env.DB, config, job, invoke);
  expect((await content.draft("walks", walk.id, "en"))?.data).toEqual({
    ...changed,
    leader: leader.id,
  });
  expect((await content.history("walks", walk.id, "en")).map(({ actor }) => actor)).toEqual([
    "migration:walk-leaders",
    "coordinator",
    "editor",
  ]);
});

it("rechecks the lookup if another profile acquires the same name before commit", async () => {
  await content.initialize();
  await create("leaders", { name: "Jo" });
  const walk = await create("walks", { guide: { name: "Jo" } });
  const commit = env.DB.batch.bind(env.DB);
  try {
    await backfillReferences(env.DB, config, job, async (revision, batch) => {
      const response = await invoke(revision, batch);
      vi.spyOn(env.DB, "batch").mockImplementationOnce(async (statements) => {
        await create("leaders", { name: "Jo" });
        return commit(statements);
      });
      return response;
    });
  } finally {
    vi.restoreAllMocks();
  }
  expect(await content.draft("walks", walk.id, "en")).toEqual(walk);
  expect(await backfillReferences(env.DB, config, job, invoke)).toEqual({
    status: "paused",
    records: [{ id: walk.id, reason: "ambiguous" }],
  });
});

it("pauses ambiguous and unresolved records, accepts a staff choice and retains successful matches", async () => {
  await content.initialize();
  const first = await create("leaders", { name: "Jo" });
  await create("leaders", { name: "Jo" });
  const sam = await create("leaders", { name: "Sam" });
  const ambiguous = await create("walks", { guide: { name: "Jo" } });
  const missing = await create("walks", { guide: { name: "Nora" } });
  const matched = await create("walks", { guide: { name: "Sam" } });
  const result = await backfillReferences(env.DB, config, job, invoke);
  assert(result.status === "paused");
  expect(result.records).toEqual(
    expect.arrayContaining([
      { id: ambiguous.id, reason: "ambiguous" },
      { id: missing.id, reason: "missing" },
    ]),
  );
  expect(await content.draft("walks", ambiguous.id, "en")).toEqual(ambiguous);
  expect(await content.draft("walks", missing.id, "en")).toEqual(missing);
  const done = await content.draft("walks", matched.id, "en");
  expect(done?.data.leader).toBe(sam.id);
  expect(await backfillReferences(env.DB, config, job, invoke)).toEqual(result);
  await saved(
    content.save(
      "walks",
      {
        ...ambiguous,
        data: { ...ambiguous.data, leader: first.id },
      },
      "staff",
    ),
  );
  const nora = await create("leaders", { name: "Nora" });
  await backfillReferences(env.DB, config, job, invoke);
  expect(await backfillReferences(env.DB, config, job, invoke)).toEqual({ status: "complete" });
  expect((await content.draft("walks", ambiguous.id, "en"))?.data.leader).toBe(first.id);
  expect((await content.draft("walks", missing.id, "en"))?.data.leader).toBe(nora.id);
  expect(await content.draft("walks", matched.id, "en")).toEqual(done);
});

it("does not pause a draft for review after staff have already supplied the reference", async () => {
  await content.initialize();
  const leader = await create("leaders", { name: "Jo" });
  const draft = await create("walks", { title: "Awaiting a leader" });
  expect(await backfillReferences(env.DB, config, job, invoke)).toEqual({
    status: "paused",
    records: [{ id: draft.id, reason: "review" }],
  });
  const progress = await backfillReferences(env.DB, config, job, async (revision, batch) => {
    const reply = await invoke(revision, batch);
    await saved(
      content.save("walks", { ...draft, data: { ...draft.data, leader: leader.id } }, "staff"),
    );
    return reply;
  });
  expect(progress.status).toBe("pending");
  expect(await backfillReferences(env.DB, config, job, invoke)).toEqual({ status: "complete" });
  expect((await content.draft("walks", draft.id, "en"))?.data.leader).toBe(leader.id);
});

it("pins the Worker before its first attempt, even if a different release resumes the backfill", async () => {
  await content.initialize();
  const jo = await create("leaders", { name: "Jo" });
  const walk = await create("walks", { guide: { name: "Jo" } });
  await expect(
    backfillReferences(env.DB, config, job, async () => {
      throw new Error("Worker interrupted");
    }),
  ).rejects.toThrow("Worker interrupted");
  expect(await content.draft("walks", walk.id, "en")).toEqual(walk);
  await backfillReferences(env.DB, config, { ...job, revision: "january" }, invoke);
  expect((await content.draft("walks", walk.id, "en"))?.data.leader).toBe(jo.id);
});

it("rejects unexpected Worker output before saving a draft", async () => {
  await content.initialize();
  const draft = await create("walks", { guide: { name: "Jo" } });
  await create("leaders", { name: "Jo" });
  const invalid = { ...job, id: "invalid" };
  await expect(backfillReferences(env.DB, config, invalid, invoke)).rejects.toThrow(
    /invalid results/iu,
  );
  expect(await content.draft("walks", draft.id, "en")).toEqual(draft);
});

it("requires one Worker result for each input before saving even a valid match", async () => {
  await content.initialize();
  await create("leaders", { name: "Jo" });
  const first = await create("walks", { guide: { name: "Jo" } });
  const second = await create("walks", { guide: { name: "Jo" } });
  const duplicate = { id: first.id, match: "Jo" };
  await expect(
    backfillReferences(env.DB, config, job, async () => [duplicate, duplicate]),
  ).rejects.toThrow(/missing result/iu);
  expect(await content.draft("walks", first.id, "en")).toEqual(first);
  expect(await content.draft("walks", second.id, "en")).toEqual(second);
});

it.each([
  { issue: "a localized source", fields: { source: "title" } },
  { issue: "a destination that is not a reference", fields: { reference: "guide" } },
  { issue: "an undeclared lookup field", fields: { match: "privateNotes" } },
])("rejects $issue in a reference backfill", async ({ fields }) => {
  await content.initialize();
  await expect(backfillReferences(env.DB, config, { ...job, ...fields }, invoke)).rejects.toThrow(
    /Backfill walk-leaders needs/u,
  );
});

it("does not let a different lookup reuse a saved checkpoint", async () => {
  await content.initialize();
  await backfillReferences(env.DB, config, job, invoke);
  await expect(
    backfillReferences(env.DB, config, { ...job, match: "alias" }, invoke),
  ).rejects.toThrow(/different definition/iu);
});

it("resumes after the source, reference and lookup field change names", async () => {
  await content.initialize();
  const walk = await create("walks", { guide: { name: " Jo " }, title: "Coast" });
  expect(await backfillReferences(env.DB, config, job, invoke)).toEqual({
    status: "paused",
    records: [{ id: walk.id, reason: "missing" }],
  });
  const renamed: ContentConfig = {
    ...config,
    collections: {
      walks: {
        publishing: true,
        fields: {
          host: { ...fields.guide, key: "guide" },
          profile: { type: "reference", collection: "leaders", key: "leader" },
        },
      },
      leaders: { publishing: true, fields: { displayName: { type: "text", key: "name" } } },
    },
  };
  const next = makeContent(env.DB, renamed);
  await next.initialize();
  const leader = await create("leaders", { name: "Jo" });
  const resume = { ...job, source: "host", reference: "profile", match: "displayName" };
  await backfillReferences(env.DB, renamed, resume, invoke);
  expect((await next.draft("walks", walk.id, "en"))?.data).toEqual({
    host: { name: " Jo " },
    profile: leader.id,
  });
  expect((await content.draft("walks", walk.id, "en"))?.data).toEqual({
    ...walk.data,
    leader: leader.id,
  });
  expect(await backfillReferences(env.DB, renamed, resume, invoke)).toEqual({ status: "complete" });
});

it("resumes an interrupted multi-page job with the retained Worker and checks behind the cursor", async () => {
  await content.initialize();
  const jo = await create("leaders", { name: "Jo" });
  const sam = await create("leaders", { name: "Sam" });
  const walks = await Promise.all(
    Array.from({ length: 13 }, () => create("walks", { guide: { name: "Jo" } })),
  );
  const first = await backfillReferences(env.DB, config, job, invoke);
  expect(first).toEqual({ status: "pending" });
  const page = await content.drafts("walks", { locale: "en" });
  const completed = page.items.filter(({ data }) => data.leader === jo.id);
  const remaining = page.items.filter(({ data }) => !data.leader);
  const changed = completed[0];
  const untouched = completed[1];
  assert(changed && untouched && remaining.length);
  await expect(
    backfillReferences(env.DB, config, job, async () => {
      throw new Error("Job interrupted after one batch");
    }),
  ).rejects.toThrow("Job interrupted after one batch");
  await saved(
    content.save(
      "walks",
      {
        ...changed,
        data: { guide: { name: "Sam" }, leader: null },
      },
      "editor",
    ),
  );
  const resume = () => backfillReferences(env.DB, config, { ...job, revision: "january" }, invoke);
  await resume();
  expect(await content.draft("walks", untouched.id, "en")).toEqual(untouched);
  expect((await content.draft("walks", changed.id, "en"))?.data.leader).toBeNull();
  expect(await resume()).toEqual({ status: "pending" });
  expect(await resume()).toEqual({ status: "complete" });
  const finished = await content.drafts("walks", { locale: "en" });
  expect(finished.items).toHaveLength(walks.length);
  for (const { id, data } of finished.items) {
    expect(data.leader).toBe(id === changed.id ? sam.id : jo.id);
  }
});

it("rolls back all the draft saves and revisions if recording their progress fails", async () => {
  const db = env.DB;
  await content.initialize();
  const leader = await create("leaders", { name: "Jo" });
  await backfillReferences(db, config, job, invoke);
  const first = await create("walks", { guide: { name: "Jo" } });
  const second = await create("walks", { guide: { name: "Jo" } });
  await db
    .prepare(`CREATE TRIGGER stop_checkpoint BEFORE UPDATE OF cursor ON migration_backfills
    WHEN OLD.cursor<>''
    BEGIN SELECT RAISE(ABORT,'checkpoint interrupted'); END`)
    .run();
  await expect(backfillReferences(db, config, job, invoke)).rejects.toThrow(
    /checkpoint interrupted/u,
  );
  expect(await content.draft("walks", first.id, "en")).toEqual(first);
  expect(await content.draft("walks", second.id, "en")).toEqual(second);
  await db.prepare("DROP TRIGGER stop_checkpoint").run();
  await backfillReferences(db, config, job, invoke);
  expect(await backfillReferences(db, config, job, invoke)).toEqual({ status: "complete" });
  for (const { id } of [first, second]) {
    expect((await content.draft("walks", id, "en"))?.data.leader).toBe(leader.id);
    expect((await content.history("walks", id, "en")).map(({ actor }) => actor)).toEqual([
      "migration:walk-leaders",
      "editor",
    ]);
  }
});

it("concurrent runs never apply two revisions to the same draft", async () => {
  await content.initialize();
  const leader = await create("leaders", { name: "Hana" });
  const walk = await create("walks", { guide: { name: "Hana" } });
  const run = () => backfillReferences(env.DB, config, job, invoke);
  await Promise.all([run(), run()]);
  expect(await run()).toEqual({ status: "complete" });
  expect((await content.draft("walks", walk.id, "en"))?.data.leader).toBe(leader.id);
  expect((await content.history("walks", walk.id, "en")).map(({ actor }) => actor)).toEqual([
    "migration:walk-leaders",
    "editor",
  ]);
});
