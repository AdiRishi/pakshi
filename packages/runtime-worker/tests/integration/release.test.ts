import content from "@pakshi/content-runtime";
import type { Change, Draft, StaffConfig } from "@repo/content-contract";
import type { JsonObject } from "@repo/protocol";
import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { assert, beforeAll, expect, it } from "vitest";

import Runtime, { install, SiteApi } from "../../src/index.ts";
import { memoryQueue, siteClient } from "../client.ts";

beforeAll(() => install(content));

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
  return { staff, schema, offered, form, client, deploy };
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
