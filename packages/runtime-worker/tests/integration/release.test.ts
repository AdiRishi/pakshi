import content from "@pakshi/content-runtime";
import data from "@pakshi/data-runtime";
import type { Change, StaffConfig } from "@repo/content-contract";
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

/** Starts a Runtime, which has not prepared any release yet. */
async function start() {
  const jobs = memoryQueue();
  const bindings = {
    DB: env.DB,
    FILES: env.FILES,
    LIMITER: env.LIMITER,
    IMAGES: env.IMAGES,
    MODULE_SECRET: "one long secret for each environment",
    JOBS: jobs.queue,
    RUN_ID: "walking-club",
    CONFIG: withCollections(calendar.collections),
    SITE_ORIGIN: "https://walks.example",
    STAFF_PROJECT: "walks",
    STAFF_ORIGIN: "https://staff.example",
    STAFF_TOKEN: "operator",
    STAFF_SECRET: crypto.randomUUID(),
    MODE: "simulated",
  };
  const runtime = new Runtime(createExecutionContext(), bindings);
  function staff(path: string, input: JsonObject | null) {
    return runtime.fetch(
      new Request(new URL(path, bindings.STAFF_ORIGIN), {
        headers: { authorization: "Bearer " + bindings.STAFF_TOKEN },
        method: "POST",
        body: JSON.stringify(input),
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
  return { staff, schema, offered, form, client, deploy, minute, managed };
}

const health = async (staff: Awaited<ReturnType<typeof launch>>["staff"]) =>
  (await staff("/api/jobs/health", null)).json();

/** Starts a Runtime and prepares its first release. */
async function launch() {
  const site = await start();
  assert((await site.staff("/schema/prepare", withCollections(calendar.collections))).ok);
  return site;
}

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

const bookings = (rules: JsonObject = {}) => ({
  modules: [
    {
      id: "data",
      runtime: "@pakshi/data-runtime",
      options: {
        collections: {
          visits: { fields: { at: { type: "text", required: true } }, ...rules },
        },
        published: [],
      },
    },
  ],
});
const oneEach = bookings({ unique: [["at"]] });

type Send = (path: string, input: JsonObject | null) => Promise<Response>;

/** Books nine o'clock, and says how that went. */
async function book(staff: Send) {
  const input = { key: crypto.randomUUID(), values: { at: "nine" } };
  const saved = await staff("/api/data/visits.create", input);
  return (await saved.json<{ status: string }>()).status;
}

it("keeps a unique rule until a release without it is live", async () => {
  const { staff, deploy, minute } = await launch();
  await deploy(oneEach, 2);
  expect(await book(staff)).toBe("saved");

  // This deployment stops after the release was prepared.
  expect((await staff("/schema/prepare", bookings())).status).toBe(200);
  await minute();
  expect(await book(staff)).toBe("duplicate");

  await deploy(bookings(), 3);
  await minute();
  expect(await book(staff)).toBe("saved");
});

it("restores a rule that another release removed, once staff have dealt with the duplicates", async () => {
  const { staff, deploy, minute } = await launch();
  await deploy(bookings(), 2);
  const revision = await (await staff("/schema/prepare", oneEach)).text();
  expect((await staff("/schema/prepare", bookings())).status).toBe(200);
  expect([await book(staff), await book(staff)]).toEqual(["saved", "saved"]);
  const next = { version: "broken", deployment: 3, revision };
  expect((await staff("/schema/begin", next)).status).toBe(200);
  expect((await staff("/schema/confirm", next)).status).toBe(200);

  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  await minute();
  log.mockRestore();
  expect(await health(staff)).toMatchObject([
    { module: "data", for: "staff", message: expect.stringContaining("one record per at") },
  ]);
  await env.DB.prepare("DELETE FROM data_visits WHERE rowid = 1").run();
  await minute();
  expect(await health(staff)).toEqual([]);
  expect(await book(staff)).toBe("duplicate");
});

it("keeps the live release's unique rule while another Runtime version starts", async () => {
  const { staff, deploy } = await launch();
  await deploy(oneEach, 2);
  expect(await book(staff)).toBe("saved");
  await start();
  expect(await book(staff)).toBe("duplicate");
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

it("reopens the editor after a cancelled deployment, which a delayed switch cannot revive", async () => {
  const { staff, schema, offered } = await launch();
  const revision = await (await staff("/schema/prepare", withCollections(expanded))).text();
  const plan = { deployment: 2, version: "first", revision };
  expect((await staff("/schema/begin", plan)).status).toBe(200);
  expect((await schema()).status).toBe(503);
  expect((await staff("/schema/cancel", plan)).status).toBe(200);
  expect((await staff("/schema/begin", plan)).status).toBe(409);
  expect((await staff("/schema/confirm", plan)).status).toBe(409);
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
