import content from "@pakshi/content-runtime";
import data from "@pakshi/data-runtime";
import { defineModule } from "@pakshi/runtime";
import type { Change, Draft, StaffConfig } from "@repo/content-contract";
import type { CommitResult } from "@repo/data-contract";
import type { RuntimeConfig } from "@repo/module-plan";
import type { JsonObject } from "@repo/protocol";
import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { assert, beforeAll, expect, it, vi } from "vitest";

import Runtime, { install, SiteApi } from "../../src/index.ts";
import { memoryQueue, siteClient } from "../client.ts";

/** Fails in a way that its types do not show. */
const broken = defineModule({
  name: "broken",
  options: Schema.Struct({ fails: Schema.Boolean }),
  migrations: [],
  make: ({ fails }) =>
    Effect.succeed({
      settle: () =>
        fails
          ? Effect.promise(() => Promise.reject(new Error("The other service hung up.")))
          : Effect.void,
    }),
});

/** Stops the first `settle` that finds it until a test lets it go on. */
let held: { readonly reached: () => void; readonly until: Promise<void> } | undefined;
const slow = defineModule({
  name: "slow",
  options: Schema.Struct({}),
  migrations: [],
  make: () =>
    Effect.succeed({
      settle: () =>
        Effect.promise(async () => {
          held?.reached();
          await held?.until;
        }),
    }),
});

beforeAll(() => {
  install(slow);
  install(content);
  install(data);
  install(broken);
});

const title = { type: "text", required: true } as const;
const walks = { publishing: true, fields: { title } } as const;
const calendar = { defaultLocale: "en", locales: ["en"], collections: { walks } } as const;
const expanded = {
  walks: { ...walks, fields: { title, distance: { type: "number" } } },
} as const;
const withCollections = (collections: JsonObject) => ({
  modules: [
    {
      id: "content",
      runtime: "@pakshi/content-runtime",
      options: { ...calendar, collections },
    },
  ],
});

/** Starts a Runtime, which has not prepared any release yet. */
async function start(config: RuntimeConfig = withCollections(calendar.collections)) {
  const jobs = memoryQueue();
  const bindings = {
    DB: env.DB,
    FILES: env.FILES,
    LIMITER: env.LIMITER,
    IMAGES: env.IMAGES,
    MODULE_SECRET: "one long secret for each environment",
    JOBS: jobs.queue,
    RUN_ID: "walking-club",
    CONFIG: config,
    SITE_ORIGIN: "https://walks.example",
    STAFF_PROJECT: "walks",
    STAFF_ORIGIN: "https://staff.example",
    STAFF_TOKEN: "operator",
    STAFF_SECRET: crypto.randomUUID(),
    MODE: "simulated",
  };
  const runtime = new Runtime(createExecutionContext(), bindings);
  function staff(path: string, input?: JsonObject | null, token = bindings.STAFF_TOKEN) {
    return runtime.fetch(
      new Request(new URL(path, bindings.STAFF_ORIGIN), {
        headers: { authorization: "Bearer " + token },
        method: input === undefined ? "GET" : "POST",
        body: input === undefined ? null : JSON.stringify(input),
      }),
    );
  }
  const schema = () => staff("/api/content/config", null);
  /** The languages and collections Studio offers, as the site declares them. */
  async function offered() {
    const { collections, ...languages } = await (await schema()).json<StaffConfig>();
    const declared = Object.entries(collections).map(
      ([name, { fieldsVersion: _version, ...definition }]) => [name, definition],
    );
    return { ...languages, collections: Object.fromEntries(declared) };
  }
  /** What an editor sends with a change to a walk, from the fields it shows now. */
  async function form() {
    const { collections } = await (await schema()).json<StaffConfig>();
    return { collection: "walks", fieldsVersion: collections["walks"]?.fieldsVersion ?? "" };
  }
  function client(schema?: string) {
    const context = Object.assign(createExecutionContext(), { props: { schema } });
    return siteClient(new SiteApi(context, bindings));
  }
  assert((await staff("/initialize", {})).ok);
  /** Prepares a release and makes it live, as a deployment does. */
  async function deploy(config: JsonObject, deployment: number) {
    const prepared = await staff("/schema/prepare", config);
    const revision = await prepared.text();
    assert(prepared.ok, revision);
    const next = { version: "version-" + deployment, deployment, revision };
    assert((await staff("/schema/begin", next)).ok);
    assert((await staff("/schema/confirm", next)).ok);
    return revision;
  }
  /** Runs the check that happens every minute, and the jobs it sends. */
  async function minute() {
    await runtime.drain();
    await jobs.deliver(runtime);
  }
  /** Asks the Runtime as a managed host does, which keeps the deployments to itself. */
  const { STAFF_PROJECT: _project, STAFF_ORIGIN: _origin, ...own } = bindings;
  function managed(live: string | undefined, path: string, input: JsonObject | null) {
    const request = new Request("https://staff" + path, {
      method: "POST",
      headers: { authorization: "Bearer operator" },
      body: JSON.stringify(input),
    });
    const host = new Runtime(createExecutionContext(), own);
    return host.managedStaff({ id: live, deployment: 1 }, request);
  }
  const managedMinute = (live: string) =>
    new Runtime(createExecutionContext(), own).drain({ id: live, deployment: 1 });
  return { staff, schema, offered, form, client, deploy, jobs, minute, managed, managedMinute };
}

const health = async (staff: Awaited<ReturnType<typeof launch>>["staff"]) =>
  (await staff("/api/jobs/health", null)).json();

/** Starts a Runtime and prepares its first release. */
async function launch(config: RuntimeConfig = withCollections(calendar.collections)) {
  const site = await start(config);
  assert((await site.staff("/schema/prepare", config)).ok);
  return site;
}

it("shows the active name in Studio while retained pages keep reading the same publication", async () => {
  const point = { type: "text" } as const;
  const original = { walks: { ...walks, fields: { meetingPoint: point } } };
  const { staff, form, client, deploy } = await launch(withCollections(original));
  const before = await form();
  const saved = await (
    await staff("/api/content/save", {
      ...before,
      locale: "en",
      data: { meetingPoint: "Clock tower" },
    })
  ).json<Change>();
  assert(saved.status === "saved");
  const { id, locale } = saved.draft;
  const changed = {
    walks: { ...walks, fields: { startLocation: { ...point, key: "meetingPoint" } } },
  };
  const revision = await deploy(withCollections(changed), 2);
  const entry = { collection: "walks", id, locale };
  const current = await (await staff("/api/content/get", entry)).json<Draft>();
  expect(current.data).toEqual({ startLocation: "Clock tower" });
  const publish = async (shown: typeof before) => {
    const review = { ...entry, ...shown, version: current.version };
    return (await staff("/api/content/publish", review)).json();
  };
  expect(await publish(before)).toEqual({ status: "changed" });
  expect(await publish(await form())).toMatchObject({ status: "saved" });
  expect((await client().contentGet("walks", id, {}))?.data).toEqual({
    meetingPoint: "Clock tower",
  });
  expect((await client(revision).contentGet("walks", id, {}))?.data).toEqual({
    startLocation: "Clock tower",
  });
});

it("rejects a release that drops a stored value and accepts a rollback to a confirmed one", async () => {
  const { staff, offered, form, deploy } = await launch();
  await deploy(withCollections(expanded), 2);
  const { fields } = expanded.walks;
  const longer = { walks: { ...walks, fields: { ...fields, duration: { type: "number" } } } };
  await deploy(withCollections(longer), 3);
  const draft = {
    ...(await form()),
    locale: "en",
    data: { duration: 90 },
  };
  expect(await (await staff("/api/content/save", draft)).json()).toMatchObject({ status: "saved" });
  const changed = { walks: { ...walks, fields: { ...fields, minutes: { type: "number" } } } };
  const refused = await staff("/schema/prepare", withCollections(changed));
  expect(refused.status).toBe(400);
  expect(await refused.text()).toContain("duration");
  await deploy(withCollections(expanded), 4);
  expect(await offered()).toEqual({ ...calendar, collections: expanded });
});

const level = { type: "select", options: ["easy", "steep"] } as const;
/** A site with walks in two languages, and with visits in its own records. */
const site = (options: JsonObject, visits: JsonObject = {}) => ({
  modules: [
    {
      id: "content",
      runtime: "@pakshi/content-runtime",
      options: { locales: ["en", "fr"], defaultLocale: "en", collections: { walks }, ...options },
    },
    {
      id: "data",
      runtime: "@pakshi/data-runtime",
      options: { collections: { visits: { fields: { level, ...visits } } }, published: [] },
    },
  ],
});

it("checks an abandoned release again, against what staff saved since", async () => {
  const { staff, form, deploy } = await launch();
  const fields = { title, level, path: { type: "text", localized: true } } as const;
  const live = { collections: { walks: { ...walks, fields } } };
  await deploy(site(live), 2);
  const easier = { ...level, options: ["easy"] };
  const changed = (change: JsonObject) => ({
    collections: { walks: { ...walks, fields: { ...fields, ...change } } },
  });
  const abandoned = {
    "The default language": site({ ...live, defaultLocale: "fr" }),
    "walks.level": site(changed({ level: easier })),
    "walks.path": site(changed({ path: { type: "text" } })),
    "one record per title": site(changed({ title: { ...title, unique: true } })),
    "visits.level": site(live, { level: easier }),
  };
  for (const release of Object.values(abandoned))
    expect((await staff("/schema/prepare", release)).status).toBe(200);

  for (const _copy of [1, 2]) {
    const written = { title: "Harbour Loop", level: "steep", path: "harbour" };
    const saved = await (
      await staff("/api/content/save", { ...(await form()), locale: "en", data: written })
    ).json<Change>();
    assert(saved.status === "saved");
    const { id, locale, version } = saved.draft;
    const decision = { ...(await form()), id, locale, version };
    expect(await (await staff("/api/content/publish", decision)).json()).toMatchObject({
      status: "saved",
    });
  }
  const visit = { key: crypto.randomUUID(), values: { level: "steep" } };
  expect(await (await staff("/api/data/visits.create", visit)).json()).toMatchObject({
    status: "saved",
  });

  for (const [reason, release] of Object.entries(abandoned)) {
    const refused = await staff("/schema/prepare", release);
    expect(await refused.text()).toContain(reason);
    expect(refused.status).toBe(400);
  }
});

/** Adds the same fields to a walk and to a visit. */
const both = (fields: JsonObject) =>
  site({ collections: { walks: { ...walks, fields: { title, ...fields } } } }, fields);

/** Publishes a walk and saves a visit with the same values. */
async function writeBoth({ staff, form }: Awaited<ReturnType<typeof launch>>, values: JsonObject) {
  const input = { ...(await form()), locale: "en", data: { title: "Pier", ...values } };
  const saved = await (await staff("/api/content/save", input)).json<Change>();
  assert(saved.status === "saved");
  const { id, locale, version } = saved.draft;
  const decision = { ...(await form()), id, locale, version };
  const visit = { key: crypto.randomUUID(), values };
  for (const change of [
    staff("/api/content/publish", decision),
    staff("/api/data/visits.create", visit),
  ])
    expect(await (await change).json()).toMatchObject({ status: "saved" });
}

const note = (preset: string) => ({ type: "text", required: true, default: preset }) as const;

it("writes no defaults for a release that never goes live", async () => {
  const club = await launch();
  await club.deploy(both({}), 2);
  await writeBoth(club, {});
  const kept = { type: "boolean", required: true, default: true } as const;
  for (const abandoned of [
    { note: note("x"), kept },
    { note: note("y") },
    { note: { type: "text" } as const },
  ])
    expect((await club.staff("/schema/prepare", both(abandoned))).status).toBe(200);
  await club.minute();
  const next = await club.staff("/schema/prepare", both({ other: { type: "text" } }));
  expect([next.status, await next.text()]).toEqual([200, expect.any(String)]);
});

it("remembers a value that people wrote, even if an abandoned release has it as its default", async () => {
  const club = await launch();
  await club.deploy(both({}), 2);
  await club.deploy(both({ note: { type: "text" } }), 3);
  await writeBoth(club, { note: "new" });
  await club.deploy(both({}), 4);
  expect((await club.staff("/schema/prepare", both({ note: note("new") }))).status).toBe(200);
  const other = { type: "text" } as const;
  for (const [release, reason] of [
    [both({ other }), "walks.note disappeared. Records with a value: 1."],
    [
      site({ collections: { walks: { ...walks, fields: { title, note: other } } } }, { other }),
      "visits.note disappeared. Records with a value: 1.",
    ],
  ] as const)
    expect(await (await club.staff("/schema/prepare", release)).text()).toContain(reason);
});

it("shows a new default from the start, and keeps it when a later release changes it", async () => {
  const club = await launch();
  await club.deploy(both({}), 2);
  await writeBoth(club, {});
  const shown = async (deployment: string) => {
    const visits = await (await club.staff("/api/data/visits.list", {})).json();
    const { items } = await club.client(deployment).contentList("walks", {});
    return [visits, { items: items.map(({ data }) => data) }];
  };
  const withNote = (value: string) => [
    { items: [expect.objectContaining({ note: value })] },
    { items: [{ title: "Pier", note: value }] },
  ];
  const first = await club.deploy(both({ note: note("x") }), 3);
  expect(await shown(first)).toMatchObject(withNote("x"));
  // The next deployment comes before the minute check has run.
  const second = await club.deploy(both({ note: note("y") }), 4);
  await club.minute();
  expect(await shown(second)).toMatchObject(withNote("x"));
});

it("finds an entry by its default title before that is stored", async () => {
  const { staff, form, deploy } = await launch();
  const club = (fields: JsonObject) => {
    const walk = { type: "reference", collection: "walks" } as const;
    const { modules } = withCollections({ walks: { ...walks, fields } });
    const collections = { visits: { fields: { walk } } };
    const options = { collections, published: ["walks"] };
    return { modules: [...modules, { id: "data", runtime: "@pakshi/data-runtime", options }] };
  };
  await deploy(club({ level }), 2);
  const input = { ...(await form()), locale: "en", data: { level: "easy" } };
  const saved = await (await staff("/api/content/save", input)).json<Change>();
  assert(saved.status === "saved");
  const { id, locale, version } = saved.draft;
  await staff("/api/content/publish", { ...(await form()), id, locale, version });
  await deploy(club({ level, title: { ...title, default: "Untitled" } }), 3);
  const search = await staff("/api/data/visits.titles", { collection: "walks", search: "unt" });
  expect(await search.json()).toEqual([{ id, title: "Untitled" }]);
});

const visitFields = {
  at: { type: "text", required: true },
  status: { type: "select", options: ["booked", "cancelled"], required: true },
} as const;
const bookings = (rules: JsonObject = {}) => ({
  modules: [
    {
      id: "data",
      runtime: "@pakshi/data-runtime",
      options: {
        collections: {
          visits: {
            fields: visitFields,
            ...rules,
          },
        },
        published: [],
      },
    },
  ],
});
const oneEach = bookings({ unique: [["at"]] });
const counted = { status: { booked: true, cancelled: false } };
const oneBooked = bookings({ unique: [{ fields: ["at"], when: counted }] });

type Send = (path: string, input: JsonObject | null) => Promise<Response>;

/** Books a time, and says how that went. */
async function book(staff: Send, at: string, status = "booked", collection = "visits") {
  const input = { key: crypto.randomUUID(), values: { at, status } };
  const saved = await staff(`/api/data/${collection}.create`, input);
  const result = await saved.json<{ status: string }>();
  return result.status;
}

/** Publishes a walk, and says how that went. */
async function announce(send: Send, name: string) {
  const { collections } = await (await send("/api/content/config", null)).json<StaffConfig>();
  const shown = {
    collection: "walks",
    fieldsVersion: collections["walks"]?.fieldsVersion ?? "",
    locale: "en",
  };
  const saving = await send("/api/content/save", { ...shown, data: { title: name } });
  const saved = await saving.json<Change>();
  assert(saved.status === "saved");
  const { id, version } = saved.draft;
  const result = await (
    await send("/api/content/publish", { ...shown, id, version })
  ).json<Change>();
  if (result.status !== "invalid") return result.status;
  expect(result.errors).toEqual({ title: "unique" });
  return "duplicate";
}

const kinds = [
  { kind: "records", strict: oneEach, relaxed: bookings(), write: book },
  {
    kind: "published entries",
    strict: withCollections({ walks: { ...walks, fields: { title: { ...title, unique: true } } } }),
    relaxed: withCollections({ walks }),
    write: announce,
  },
];

it.each(kinds)(
  "keeps a unique rule of $kind until a release without it is live",
  async ({ strict, relaxed, write }) => {
    const { staff, deploy, minute } = await launch();
    await deploy(strict, 2);
    expect(await write(staff, "nine")).toBe("saved");

    // This deployment stops after the release was prepared.
    expect((await staff("/schema/prepare", relaxed)).status).toBe(200);
    await minute();
    expect(await write(staff, "nine")).toBe("duplicate");
    expect((await staff("/schema/prepare", strict)).status).toBe(200);

    await deploy(relaxed, 3);
    await minute();
    expect(await write(staff, "nine")).toBe("saved");
    expect(await (await staff("/schema/prepare", strict)).text()).toContain(
      "Combinations stored more than once: 1.",
    );
  },
);

it("replaces a rule whose condition changed, once the new one is live", async () => {
  const { staff, deploy, minute } = await launch();
  await deploy(oneEach, 2);
  expect(await book(staff, "nine")).toBe("saved");
  expect((await staff("/schema/prepare", oneBooked)).status).toBe(200);
  await minute();
  expect(await book(staff, "nine", "cancelled")).toBe("duplicate");
  await deploy(oneBooked, 3);
  await minute();
  expect(await book(staff, "nine", "cancelled")).toBe("saved");
  expect(await book(staff, "nine")).toBe("duplicate");
});

it.each(kinds)(
  "brings a unique rule of $kind back with a rollback, and drops one that was only prepared",
  async ({ strict, relaxed, write }) => {
    const { staff, deploy, minute } = await launch();
    await deploy(strict, 2);
    await deploy(relaxed, 3);
    await minute();
    await deploy(strict, 4);
    await minute();
    expect(await write(staff, "nine")).toBe("saved");
    expect(await write(staff, "nine")).toBe("duplicate");

    await deploy(relaxed, 5);
    await minute();
    // The live site follows a rule that waits for its release, until another one is prepared.
    expect((await staff("/schema/prepare", strict)).status).toBe(200);
    expect(await write(staff, "nine")).toBe("duplicate");
    expect((await staff("/schema/prepare", { modules: [], colour: "red" })).status).toBe(400);
    expect((await staff("/schema/prepare", relaxed)).status).toBe(200);
    expect(await write(staff, "nine")).toBe("saved");
  },
);

it.each(kinds)(
  "keeps a unique rule of $kind on a managed host until its route names a release without it",
  async ({ strict, relaxed, write }) => {
    const { managed, managedMinute } = await launch();
    const prepare = async (live: string | undefined, config: JsonObject) =>
      (await managed(live, "/schema/prepare", config)).text();
    const first = await prepare(undefined, strict);
    const writing = (live: string) => write((path, input) => managed(live, path, input), "nine");
    await managedMinute(first);
    expect(await writing(first)).toBe("saved");
    const second = await prepare(first, relaxed);
    await managedMinute(first);
    expect(await writing(first)).toBe("duplicate");
    await managedMinute(second);
    expect(await writing(second)).toBe("saved");
  },
);

it("publishes what staff scheduled, whatever an abandoned release would say about it", async () => {
  const { staff, form, client, deploy, minute } = await launch();
  const shown = (fields: JsonObject) => withCollections({ walks: { ...walks, fields } });
  const text = { type: "text" } as const;
  const revision = await deploy(shown({ title, level, note: text }), 2);
  const narrower = { type: "select", options: ["easy"] } as const;
  const abandoned = shown({ title, level: narrower, note: { ...text, required: true } });
  expect((await staff("/schema/prepare", abandoned)).status).toBe(200);

  const data = { title: "Pier", level: "steep" };
  const input = { ...(await form()), locale: "en", data };
  const saved = await (await staff("/api/content/save", input)).json<Change>();
  assert(saved.status === "saved");
  const { id, locale, version } = saved.draft;
  const at = Date.now() + 60_000;
  const decision = { ...(await form()), id, locale, version, at };
  expect(await (await staff("/api/content/schedule", decision)).json()).toMatchObject({
    status: "saved",
  });
  vi.setSystemTime(at);
  await minute();
  vi.useRealTimers();
  expect((await client(revision).contentGet("walks", id, {}))?.data).toEqual(data);
});

it("restores a missing rule, and runs the minute's other work when it cannot", async () => {
  const { staff, deploy, minute } = await launch();
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  await deploy(oneEach, 2);
  const [rule] = (
    await env.DB.prepare(
      "SELECT name FROM sqlite_schema WHERE name LIKE 'data_visits:one_per%'",
    ).all<{ name: string }>()
  ).results;
  assert(rule);
  await env.DB.prepare(`DROP INDEX "${rule.name}"`).run();
  const [first, second] = ["nine", "nine"];
  expect([await book(staff, first), await book(staff, second)]).toEqual(["saved", "saved"]);
  await env.DB.prepare("INSERT INTO jobs_failures VALUES (?,?,?,?,?,?,?,?)")
    .bind("old", "data", "mail", "null", "failed", 1, "Gone", "2020-01-01T00:00:00.000Z")
    .run();

  await minute();
  expect(log.mock.calls.join()).toContain(
    "visits allows one record per at. Combinations stored more than once: 1.",
  );
  expect((await env.DB.prepare("SELECT id FROM jobs_failures").all()).results).toEqual([]);
  expect(await health(staff)).toEqual([
    {
      module: "data",
      for: "staff",
      message:
        "visits allows one record per at. Combinations stored more than once: 1. Change those records first.",
    },
  ]);

  await env.DB.prepare("DELETE FROM data_visits WHERE rowid = 1").run();
  await minute();
  expect(await health(staff)).toEqual([]);
  expect(await book(staff, "nine")).toBe("duplicate");
  log.mockRestore();
});

it("fills a default after the rule that it would break is gone", async () => {
  const { staff, deploy, minute } = await launch();
  const visits = (kind: JsonObject, rules: JsonObject = {}) =>
    bookings({ fields: { at: { type: "text", required: true }, kind }, ...rules });
  await deploy(visits({ type: "text" }, { unique: [["at", "kind"]] }), 2);
  for (const _copy of [1, 2]) {
    const input = { key: crypto.randomUUID(), values: { at: "nine" } };
    expect(await (await staff("/api/data/visits.create", input)).json()).toMatchObject({
      status: "saved",
    });
  }
  await deploy(visits(note("walk")), 3);
  await minute();
  const { results } = await env.DB.prepare("SELECT kind FROM data_visits").all();
  expect(results).toEqual([{ kind: "walk" }, { kind: "walk" }]);
});

/** Puts a release live whose rule was removed by another prepared one, with duplicates stored. */
async function launchBroken(live: JsonObject, before: JsonObject, other: JsonObject) {
  const club = await launch();
  const { staff, deploy } = club;
  await deploy(before, 2);
  const revision = await (await staff("/schema/prepare", live)).text();
  expect((await staff("/schema/prepare", other)).status).toBe(200);
  expect([await book(staff, "nine"), await book(staff, "nine")]).toEqual(["saved", "saved"]);
  const next = { version: "broken", deployment: 3, revision };
  expect((await staff("/schema/begin", next)).status).toBe(200);
  expect((await staff("/schema/confirm", next)).status).toBe(200);
  return club;
}

it("keeps trying to restore a rule after another release was refused", async () => {
  const { staff, minute } = await launchBroken(oneEach, bookings(), bookings());
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  await minute();
  expect(log.mock.calls.join()).toContain("visits allows one record per at.");
  const refused = await staff("/schema/prepare", bookings({ unique: [["status"]] }));
  expect(refused.status).toBe(400);
  await env.DB.prepare("DELETE FROM data_visits WHERE rowid = 1").run();
  await minute();
  log.mockRestore();
  expect(await book(staff, "nine")).toBe("duplicate");
});

it("asks the operator to change internal records, because staff cannot", async () => {
  const internal = bookings({ unique: [["at"]], internal: true });
  const { staff, minute } = await launchBroken(internal, bookings(), bookings());
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  await minute();
  log.mockRestore();
  expect(await health(staff)).toMatchObject([
    { module: "data", for: "operator", message: expect.stringContaining("visits allows one") },
  ]);
});

it("settles one collection when another still has duplicates", async () => {
  const two = (visits: JsonObject, walks: JsonObject) => ({
    modules: [
      {
        id: "data",
        runtime: "@pakshi/data-runtime",
        options: {
          collections: {
            visits: { fields: visitFields, ...visits },
            walks: { fields: visitFields, ...walks },
          },
          published: [],
        },
      },
    ],
  });
  const rule = { unique: [["at"]] };
  const { staff, minute } = await launchBroken(two(rule, {}), two({}, rule), two({}, rule));
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  await minute();
  log.mockRestore();
  const walk = () => book(staff, "nine", "booked", "walks");
  expect([await walk(), await walk()]).toEqual(["saved", "saved"]);
});

it("restores a rule that an older release removed because it settled too late", async () => {
  const { staff, deploy, minute } = await launch();
  const withSlow = (rules: JsonObject = {}) => ({
    modules: [{ id: "slow", runtime: "@example/slow", options: {} }, ...bookings(rules).modules],
  });
  const waiting = Promise.withResolvers<void>();
  const reached = Promise.withResolvers<void>();
  held = { reached: reached.resolve, until: waiting.promise };
  const { promise: started } = reached;
  await deploy(withSlow(), 2);
  const late = minute();
  await started;
  held = undefined;
  await deploy(withSlow({ unique: [["at"]] }), 3);
  await minute();
  waiting.resolve();
  await late;
  await minute();
  expect([await book(staff, "nine"), await book(staff, "nine")]).toEqual(["saved", "duplicate"]);
});

it("settles a release while the queue is out of reach", async () => {
  const { staff, deploy, jobs, minute } = await launch();
  await deploy(oneEach, 2);
  expect(await book(staff, "nine")).toBe("saved");
  await deploy(bookings(), 3);
  await env.DB.prepare("INSERT INTO jobs_saved VALUES (?,?,?,?,?,?,?)")
    .bind("due", "data", "mail", "null", "2020-01-01T00:00:00.000Z", "first", "2020")
    .run();
  jobs.queue.sendBatch = () => Promise.reject(new Error("The queue is down."));
  await expect(minute()).rejects.toThrow("The queue is down.");
  expect(await book(staff, "nine")).toBe("saved");
});

it("runs the minute check and prepares the next release when a module breaks", async () => {
  const { staff, deploy, minute } = await launch();
  const withBroken = (fails: boolean) => ({
    modules: [{ id: "broken", runtime: "@example/broken", options: { fails } }],
  });
  await deploy(withBroken(true), 2);
  await env.DB.prepare("INSERT INTO jobs_failures VALUES (?,?,?,?,?,?,?,?)")
    .bind("old", "broken", "mail", "null", "failed", 1, "Gone", "2020-01-01T00:00:00.000Z")
    .run();
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  await minute();
  expect(log.mock.calls.join()).toContain("broken: The other service hung up.");
  expect(await health(staff)).toEqual([
    { module: "broken", for: "operator", message: "The other service hung up." },
  ]);
  expect((await env.DB.prepare("SELECT id FROM jobs_failures").all()).results).toEqual([]);
  expect((await staff("/schema/prepare", withBroken(false))).status).toBe(200);
  log.mockRestore();
});

it("asks the database one thing in a minute without work", async () => {
  const { deploy, minute } = await launch();
  await deploy(oneEach, 2);
  await minute();
  const prepared = vi.spyOn(env.DB, "prepare");
  await minute();
  const queries = prepared.mock.calls.map(([query]) => query);
  prepared.mockRestore();
  expect(queries.filter((query) => query.includes("settled"))).toHaveLength(1);
  expect(
    queries.filter((query) => query.includes("jobs_") || query.includes("settled")),
  ).toHaveLength(1);
});

it("lets a managed host return to a release that ran, but not to one it only prepared", async () => {
  const { managed } = await launch();
  const prepare = (live: string | undefined, collections: JsonObject) =>
    managed(live, "/schema/prepare", withCollections(collections));
  const note = { type: "text" } as const;
  const abandoned = { walks: { ...walks, fields: { title, note } } };
  expect((await prepare(undefined, abandoned)).status).toBe(200);
  const live = await (await prepare(undefined, expanded)).text();
  const { collections } = await (
    await managed(live, "/api/content/config", null)
  ).json<StaffConfig>();
  const draft = {
    collection: "walks",
    fieldsVersion: collections["walks"]?.fieldsVersion ?? "",
    locale: "en",
    data: { distance: 4.5 },
  };
  expect(await (await managed(live, "/api/content/save", draft)).json()).toMatchObject({
    status: "saved",
  });
  const refused = await prepare(live, abandoned);
  expect(refused.status).toBe(400);
  expect(await refused.text()).toContain("walks.distance disappeared");
  expect((await prepare(live, calendar.collections)).status).toBe(200);
});

it("keeps old pages on their own fields while staff follow the confirmed release", async () => {
  const { staff, schema, offered, form, client } = await launch();
  const original = await (await staff("/schema/prepare", withCollections({ walks }))).text();
  const revision = await (await staff("/schema/prepare", withCollections(expanded))).text();
  expect(await offered()).toEqual(calendar);
  const next = { deployment: 2, version: "new-calendar", revision };
  const activate = () => staff("/schema/confirm", next);
  expect((await staff("/schema/begin", next)).status).toBe(200);
  expect((await schema()).status).toBe(503);
  expect((await client(revision).contentList("walks", {})).items).toEqual([]);
  expect((await activate()).status).toBe(200);
  expect((await activate()).status).toBe(200);
  expect(await offered()).toMatchObject({ collections: expanded });
  const shown = await form();
  const data = { title: "Harbour Loop", distance: 4.5 };
  const saved = await (
    await staff("/api/content/save", { ...shown, locale: "en", data })
  ).json<Change>();
  assert(saved.status === "saved");
  const { id, version, locale } = saved.draft;
  const publish = await staff("/api/content/publish", { ...shown, id, locale, version });
  expect(await publish.json()).toMatchObject({ status: "saved" });
  const rollback = { deployment: 3, version: "old-calendar", revision: original };
  expect((await staff("/schema/begin", rollback)).status).toBe(200);
  expect((await staff("/schema/confirm", rollback)).status).toBe(200);
  expect((await activate()).status).toBe(409);
  expect(await offered()).toEqual(calendar);
  for (const site of [client(), client(original)]) {
    expect((await site.contentGet("walks", id, {}))?.data).toEqual({ title: data.title });
  }
  expect((await client(revision).contentGet("walks", id, {}))?.data).toEqual(data);
});

it("allows a corrected release after cancellation without a delayed switch closing the editor", async () => {
  const { staff, schema, offered } = await launch();
  const revision = await (await staff("/schema/prepare", withCollections(expanded))).text();
  const plan = { deployment: 2, version: "first", revision };
  expect((await staff("/schema/begin", plan)).status).toBe(200);
  expect((await staff("/schema/cancel", plan)).status).toBe(200);
  expect((await staff("/schema/begin", plan)).status).toBe(409);
  expect((await staff("/schema/confirm", plan)).status).toBe(409);
  expect((await schema()).status).toBe(200);
  const corrected = { ...plan, version: "second" };
  expect((await staff("/schema/begin", corrected)).status).toBe(200);
  expect((await staff("/schema/confirm", corrected)).status).toBe(200);
  expect((await staff("/schema/cancel", corrected)).status).toBe(409);
  expect(await offered()).toMatchObject({ collections: expanded });
});

it("rejects an unknown release and incompatible fields before a site can use them", async () => {
  const { staff, offered, client } = await launch();
  const edit = withCollections(expanded);
  expect((await staff("/schema/prepare", edit, "invalid")).status).toBe(401);
  expect((await staff("/schema/prepare", { ...edit, colour: "red" })).status).toBe(400);
  const invalid = { ...walks, fields: { title: { type: "number" } } };
  const refused = await staff("/schema/prepare", withCollections({ walks: invalid }));
  expect(refused.status).toBe(400);
  const next = { version: "guess", deployment: 2, revision: "0".repeat(64) };
  expect((await staff("/schema/begin", next)).status).toBe(409);
  await expect(client(next.revision).contentList("walks", {})).rejects.toThrow(
    /not been prepared/u,
  );
  expect(await offered()).toEqual(calendar);
});

it("recognises the same release when Cloudflare reorders the keys of its settings", async () => {
  const { staff } = await launch();
  const detail = { type: "text" } as const;
  const release = async (fields: JsonObject) => {
    const config = withCollections({ walks: { ...walks, fields } });
    return (await staff("/schema/prepare", config)).text();
  };
  const saved = await release({ title, detail });
  expect(saved).toMatch(/^[a-f0-9]{64}$/u);
  expect(await release({ detail, title })).toBe(saved);
});

it("keeps the editor open while a release that changes no settings is pending", async () => {
  const { staff, offered, deploy } = await launch();
  const revision = await deploy(withCollections(expanded), 2);
  const site = { deployment: 3, version: "new-design", revision };
  expect((await staff("/schema/begin", site)).ok).toBe(true);
  expect(await offered()).toMatchObject({ collections: expanded });
  expect((await staff("/schema/cancel", site)).ok).toBe(true);
  expect((await staff("/schema/begin", site)).status).toBe(409);
  expect(await offered()).toMatchObject({ collections: expanded });
});

const climbs = (fields: JsonObject) => ({
  modules: [
    {
      id: "data",
      runtime: "@pakshi/data-runtime",
      options: { collections: { climbs: { fields } }, published: [] },
    },
  ],
});
const climb = (id: string, values: JsonObject) => [
  { type: "create", collection: "climbs", id, key: id, values },
];

const route = { type: "text" } as const;
const marked = climbs({ route: { ...route, unique: true } });

it("prepares the first release of a new site without settling one that has no tables", async () => {
  const problems = vi.spyOn(console, "error");
  const { offered, deploy, minute } = await start();
  await deploy(withCollections(calendar.collections), 1);
  await minute();
  expect(problems).not.toHaveBeenCalled();
  problems.mockRestore();
  expect(await offered()).toEqual(calendar);
});

it("starts again after records use a choice that a later release added", async () => {
  const level = (...options: string[]) => climbs({ level: { type: "select", options } });
  const { staff, client, deploy } = await launch(level("easy"));
  const site = client(await deploy(level("easy", "hard"), 1));
  const saved = await site.invoke<CommitResult>("data", "commit", climb("one", { level: "hard" }));
  expect(saved).toMatchObject({ status: "saved" });
  expect((await staff("/initialize", {})).status).toBe(200);
});

it("keeps the live release's unique rule while another Runtime version starts", async () => {
  const { client, deploy } = await launch(climbs({ route }));
  const site = client(await deploy(marked, 1));
  const add = (id: string) =>
    site.invoke<CommitResult>("data", "commit", climb(id, { route: "North face" }));
  expect(await add("one")).toMatchObject({ status: "saved" });
  await start(climbs({ route }));
  expect(await add("two")).toMatchObject({ status: "duplicate", fields: ["route"] });
});

it("starts again after records share a value that the first release kept unique", async () => {
  const { staff, client, deploy, minute } = await launch(marked);
  const site = client(await deploy(climbs({ route }), 2));
  await minute();
  for (const id of ["one", "two"])
    expect(
      await site.invoke<CommitResult>("data", "commit", climb(id, { route: "North face" })),
    ).toMatchObject({ status: "saved" });
  expect((await staff("/initialize", {})).status).toBe(200);
});

it("does not bring back a unique rule that a later release removed", async () => {
  const { staff, client, deploy, minute } = await launch(marked);
  const site = client(await deploy(climbs({ route }), 2));
  await minute();
  const add = (id: string) =>
    site.invoke<CommitResult>("data", "commit", climb(id, { route: "North face" }));
  expect(await add("one")).toMatchObject({ status: "saved" });
  expect((await staff("/initialize", {})).status).toBe(200);
  expect(await add("two")).toMatchObject({ status: "saved" });
});
