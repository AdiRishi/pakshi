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
  async function deploy(config: JsonObject, deployment: number, change = "") {
    const prepared = await staff("/schema/prepare" + change, config);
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
  return { staff, schema, offered, form, client, deploy, minute };
}

const health = async (staff: Awaited<ReturnType<typeof launch>>["staff"]) =>
  (await staff("/api/jobs/health", null)).json();

/** Starts a Runtime and prepares its first release. */
async function launch() {
  const site = await start();
  assert((await site.staff("/schema/prepare", withCollections(calendar.collections))).ok);
  return site;
}

it("gives site code the main address, which is the first one until there is a domain", async () => {
  const config = withCollections(calendar.collections);
  const address = async () => {
    const { staff, client } = await start();
    const revision = await (await staff("/schema/prepare", config)).text();
    return client(revision).invoke("site", "url", null);
  };
  expect(await address()).toBe("https://walks.example");
  await env.DB.exec(
    "INSERT INTO runtime_addresses VALUES ('https://walks.example', 0), ('https://club.example', 1), ('https://old.example', 0)",
  );
  expect(await address()).toBe("https://club.example");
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
  await deploy(withCollections(expanded), 4, "?rollback");
  expect(await offered()).toEqual({ ...calendar, collections: expanded });
});

/** A site whose published walks and own visits both have these optional fields. */
const holding = (fields: JsonObject) => ({
  modules: [
    ...withCollections({ walks: { ...walks, fields: { title, ...fields } } }).modules,
    {
      id: "data",
      runtime: "@pakshi/data-runtime",
      options: {
        collections: { visits: { fields: { name: { type: "text" }, ...fields } } },
        published: [],
      },
    },
  ],
});
const bare = holding({});
const noted = holding({ note: { type: "text" } });

it("lets only a rollback hide what people wrote, whichever definitions were live before", async () => {
  const { staff, deploy } = await launch();
  await deploy(noted, 2);
  await deploy(bare, 3);
  await deploy(noted, 4);
  const visit = { key: "asha", values: { note: "Allergic to latex" } };
  assert((await staff("/api/data/visits.create", visit)).ok);

  const refused = await staff("/schema/prepare", bare);
  expect(refused.status).toBe(400);
  expect(await refused.text()).toContain("visits.note disappeared. Records with a value: 1.");
  await deploy(bare, 5, "?rollback");
  // The live release hides the value already, so new code for it can go out.
  await deploy(bare, 6);
});

it("refuses to go forward past a rollback while a removed field has values again", async () => {
  const { staff, form, deploy } = await launch();
  const newest = holding({ other: { type: "text" } });
  await deploy(bare, 2);
  await deploy(noted, 3);
  await deploy(newest, 4);
  await deploy(noted, 5, "?rollback");
  const draft = { ...(await form()), locale: "en" };
  const saved = await (
    await staff("/api/content/save", { ...draft, data: { note: "Allergic to latex" } })
  ).json<Change>();
  assert(saved.status === "saved");
  const visit = { key: "asha", values: { note: "Allergic to latex" } };
  const added = await staff("/api/data/visits.create", visit);
  const { row } = await added.json<{ row: { id: string; version: string } }>();

  const refusal = async () => {
    const response = await staff("/schema/prepare?rollback", newest);
    return `${response.status} ${await response.text()}`;
  };
  expect(await refusal()).toMatch(/^400 .*walks\.note disappeared/u);
  // The first release never had the field, but its values still matter to the newest one.
  await deploy(bare, 6, "?rollback");
  expect(await refusal()).toMatch(/^400 .*walks\.note disappeared/u);

  await deploy(noted, 7);
  const { id, version } = saved.draft;
  await staff("/api/content/save", { ...draft, id, version, data: { note: null } });
  expect(await refusal()).toMatch(/^400 .*visits\.note disappeared/u);
  const cleared = { id: row.id, version: row.version, changes: { note: null } };
  assert((await staff("/api/data/visits.update", cleared)).ok);
  await deploy(newest, 8);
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

it("lets a rollback return to a release that ran, but not to one that was only prepared", async () => {
  const { staff, deploy, form } = await launch();
  const back = (collections: JsonObject) =>
    staff("/schema/prepare?rollback", withCollections(collections));
  const abandoned = { walks: { ...walks, fields: { title, note: { type: "text" } } } };
  await deploy(withCollections(calendar.collections), 1);
  expect((await staff("/schema/prepare", withCollections(abandoned))).status).toBe(200);
  await deploy(withCollections(expanded), 2);
  const draft = { ...(await form()), locale: "en", data: { distance: 4.5 } };
  expect(await (await staff("/api/content/save", draft)).json()).toMatchObject({ status: "saved" });
  const refused = await back(abandoned);
  expect(refused.status).toBe(400);
  expect(await refused.text()).toContain("walks.distance disappeared");
  expect((await back(calendar.collections)).status).toBe(200);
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

it("shows staff a new order of the fields as soon as it is live", async () => {
  const { offered, deploy } = await launch();
  const distance = { type: "number" };
  const shown = async () => Object.keys((await offered()).collections.walks?.fields ?? {});
  await deploy(withCollections({ walks: { ...walks, fields: { title, distance } } }), 2);
  expect(await shown()).toEqual(["title", "distance"]);
  await deploy(withCollections({ walks: { ...walks, fields: { distance, title } } }), 3);
  expect(await shown()).toEqual(["distance", "title"]);
});
