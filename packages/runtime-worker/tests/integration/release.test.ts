import content from "@pakshi/content-runtime";
import data from "@pakshi/data-runtime";
import type { Change, Draft, StaffConfig } from "@repo/content-contract";
import type { JsonObject } from "@repo/protocol";
import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { assert, beforeAll, expect, it, vi } from "vitest";

import Runtime, { install, SiteApi } from "../../src/index.ts";
import { memoryQueue, siteClient } from "../client.ts";

beforeAll(() => {
  install(content);
  install(data);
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

async function launch(collections: JsonObject = calendar.collections) {
  const bindings = {
    DB: env.DB,
    FILES: env.FILES,
    LIMITER: env.LIMITER,
    IMAGES: env.IMAGES,
    JOBS: memoryQueue().queue,
    RUN_ID: "walking-club",
    CONFIG: withCollections(collections),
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
  /** Runs the check that happens every minute. */
  const minute = () => runtime.drain();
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
  return { staff, schema, offered, form, client, deploy, minute, managed, managedMinute };
}

it("shows the active name in Studio while retained pages keep reading the same publication", async () => {
  const point = { type: "text" } as const;
  const original = { walks: { ...walks, fields: { meetingPoint: point } } };
  const { staff, form, client, deploy } = await launch(original);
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
  const visit = { collection: "visits", key: crypto.randomUUID(), values: { level: "steep" } };
  expect(await (await staff("/api/data/create", visit)).json()).toMatchObject({ status: "saved" });

  for (const [reason, release] of Object.entries(abandoned)) {
    const refused = await staff("/schema/prepare", release);
    expect(await refused.text()).toContain(reason);
    expect(refused.status).toBe(400);
  }
});

it("counts only what people wrote in a field that a release takes away again", async () => {
  const { staff, form, deploy } = await launch();
  const status = { type: "text", required: true, default: "new" } as const;
  const active = { type: "boolean", required: true, default: true } as const;
  const longer = { ...title, localized: true, default: "Untitled" } as const;
  const shown = { level, subtitle: longer, status, active };
  const collections = (fields: JsonObject) => ({
    collections: { walks: { ...walks, fields: { title, ...fields } } },
  });
  const without = site(collections({ level }));
  const extended = site(collections(shown), { status, active });
  await deploy(without, 2);
  const saveWalk = async (data: JsonObject) => {
    const input = { ...(await form()), locale: "en", data: { title: "Pier", ...data } };
    const saved = await (await staff("/api/content/save", input)).json<Change>();
    assert(saved.status === "saved");
    const { id, locale, version } = saved.draft;
    const decision = { ...(await form()), id, locale, version };
    expect(await (await staff("/api/content/publish", decision)).json()).toMatchObject({
      status: "saved",
    });
  };
  const saveVisit = async (values: JsonObject) => {
    const input = { collection: "visits", key: crypto.randomUUID(), values };
    expect(await (await staff("/api/data/create", input)).json()).toMatchObject({
      status: "saved",
    });
  };
  await saveWalk({});
  await saveVisit({ level: "easy" });

  // The abandoned release fills in its defaults, which nobody wrote.
  expect((await staff("/schema/prepare", extended)).status).toBe(200);
  const next = site(collections({ level, note: { type: "text" } }), { note: { type: "text" } });
  const accepted = await staff("/schema/prepare", next);
  expect([accepted.status, await accepted.text()]).toEqual([200, expect.any(String)]);

  await deploy(extended, 3);
  await saveWalk({ status: "old" });
  await saveVisit({ level: "easy", active: false });
  await deploy(without, 4);
  const other = { type: "number" } as const;
  for (const [reason, release] of [
    ["walks.status disappeared. Records with a value: 1.", site(collections({ level, other }))],
    [
      "visits.active disappeared. Records with a value: 1.",
      site(collections(shown), { other, status }),
    ],
  ] as const)
    expect(await (await staff("/schema/prepare", release)).text()).toContain(reason);
});

const bookings = (rules: JsonObject = {}) => ({
  modules: [
    {
      id: "data",
      runtime: "@pakshi/data-runtime",
      options: {
        collections: {
          visits: {
            fields: {
              at: { type: "text", required: true },
              status: { type: "select", options: ["booked", "cancelled"], required: true },
            },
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

/** Books a time, and says how that went. */
async function book(
  staff: (path: string, input: JsonObject) => Promise<Response>,
  at: string,
  status = "booked",
) {
  const input = { collection: "visits", key: crypto.randomUUID(), values: { at, status } };
  const result = await (await staff("/api/data/create", input)).json<{ status: string }>();
  return result.status;
}

it("keeps a rule of the live release until one without it is live", async () => {
  const { staff, deploy, minute } = await launch();
  await deploy(oneEach, 2);
  expect(await book(staff, "nine")).toBe("saved");

  // This deployment stops after the release was prepared.
  expect((await staff("/schema/prepare", bookings())).status).toBe(200);
  await minute();
  expect(await book(staff, "nine")).toBe("duplicate");

  await deploy(bookings(), 3);
  await minute();
  expect(await book(staff, "nine")).toBe("saved");
});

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

it("brings a rule back with a rollback, and removes one that only an abandoned release had", async () => {
  const { staff, deploy, minute } = await launch();
  await deploy(oneEach, 2);
  await deploy(bookings(), 3);
  await minute();
  await deploy(oneEach, 4);
  await minute();
  expect(await book(staff, "nine")).toBe("saved");
  expect(await book(staff, "nine")).toBe("duplicate");

  await deploy(bookings(), 5);
  expect((await staff("/schema/prepare", oneBooked)).status).toBe(200);
  expect((await staff("/schema/prepare", bookings())).status).toBe(200);
  await minute();
  expect(await book(staff, "nine")).toBe("saved");
});

it("keeps a rule on a managed host until its route names a release without it", async () => {
  const { managed, managedMinute } = await launch();
  const prepare = async (live: string | undefined, config: JsonObject) =>
    (await managed(live, "/schema/prepare", config)).text();
  const strict = await prepare(undefined, oneEach);
  const booking = (live: string) =>
    book((path, input) => managed(live, path, input ?? null), "nine");
  await managedMinute(strict);
  expect(await booking(strict)).toBe("saved");
  const relaxed = await prepare(strict, bookings());
  await managedMinute(strict);
  expect(await booking(strict)).toBe("duplicate");
  await managedMinute(relaxed);
  expect(await booking(relaxed)).toBe("saved");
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

  await env.DB.prepare("DELETE FROM data_visits WHERE rowid = 1").run();
  await minute();
  expect(await book(staff, "nine")).toBe("duplicate");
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
