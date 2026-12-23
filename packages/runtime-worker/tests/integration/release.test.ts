import type { Change, ContentConfig, Draft } from "@repo/content-contract";
import type { JsonObject } from "@repo/protocol";
import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { assert, expect, it } from "vitest";

import Runtime, { SiteApi } from "../../src/index.ts";

const title = { type: "text", required: true } as const;
const walks = { publishing: true, fields: { title } } as const;
const content = {
  id: "content",
  defaultLocale: "en",
  locales: ["en"],
  collections: { walks },
} as const;
const expanded = {
  walks: { ...walks, fields: { title, distance: { type: "number" } } },
} as const;

async function launch(installed: ContentConfig = content, workflows = false) {
  const bindings = {
    DB: env.DB,
    RUN_ID: "walking-club",
    CONFIG: { content: installed },
    SITE_ORIGIN: "https://walks.example",
    STAFF_PROJECT: "walks",
    ...(workflows && { WORKFLOW_ENVIRONMENT: "walks-runtime" }),
    STAFF_ORIGIN: "https://staff.example",
    STAFF_TOKEN: "operator",
    STAFF_SECRET: crypto.randomUUID(),
    MODE: "simulated",
  };
  const runtime = new Runtime(createExecutionContext(), bindings);
  function staff(path: string, input?: JsonObject, token = bindings.STAFF_TOKEN) {
    return runtime.fetch(
      new Request(new URL(path, bindings.STAFF_ORIGIN), {
        headers: { authorization: "Bearer " + token },
        method: input ? "POST" : "GET",
        body: input ? JSON.stringify(input) : null,
      }),
    );
  }
  function client(schema?: string) {
    return new SiteApi(Object.assign(createExecutionContext(), { props: { schema } }), bindings);
  }
  assert((await staff("/initialize", {})).ok);
  return { staff, client, runtime };
}

it("keeps Studio and scheduled work available before an older installation finishes upgrading", async () => {
  const { staff, runtime } = await launch();
  await env.DB.batch([
    env.DB.prepare("DROP TABLE collection_release"),
    env.DB.prepare("DROP TABLE collection_revisions"),
  ]);
  expect(await (await staff("/content")).json()).toEqual(content);
  await runtime.drain();
  expect((await staff("/initialize", {})).ok).toBe(true);
  expect(await (await staff("/content")).json()).toEqual(content);
});

it("shows the active name in Studio while retained pages keep reading the same publication", async () => {
  const point = { type: "text" } as const;
  const original = { walks: { ...walks, fields: { meetingPoint: point } } };
  const { staff, client } = await launch({ ...content, collections: original });
  const saved = await (
    await staff("/content/walks?field=meetingPoint", {
      locale: "en",
      data: { meetingPoint: "Clock tower" },
    })
  ).json<Change>();
  assert(saved.status === "saved");
  const { id, locale } = saved.draft;
  const path = "/content/walks/" + id;
  const changed = {
    walks: { ...walks, fields: { startLocation: { ...point, key: "meetingPoint" } } },
  };
  const prepared = await staff("/schema/prepare", { content: changed });
  assert(prepared.ok);
  const revision = await prepared.text();
  const next = { version: "next", deployment: 2, revision };
  assert((await staff("/schema/begin", next)).ok);
  assert((await staff("/schema/confirm", next)).ok);
  const current = await (await staff(path + "?locale=en")).json<Draft>();
  expect(current.data).toEqual({ startLocation: "Clock tower" });
  const review = { id, locale, version: current.version };
  expect((await staff(path + "/publish?field=meetingPoint", review)).status).toBe(412);
  const published = await staff(path + "/publish?field=startLocation", review);
  expect(await published.json()).toMatchObject({ status: "saved" });
  expect((await client().contentGet("walks", id, {}))?.data).toEqual({
    meetingPoint: "Clock tower",
  });
  expect((await client(revision).contentGet("walks", id, {}))?.data).toEqual({
    startLocation: "Clock tower",
  });
});

it("rejects an unknown omission and accepts a rollback to a confirmed release", async () => {
  const { staff } = await launch();
  async function activate(collections: JsonObject, deployment: number) {
    const prepared = await staff("/schema/prepare", { content: collections });
    assert(prepared.ok);
    const next = { version: "version-" + deployment, deployment, revision: await prepared.text() };
    assert((await staff("/schema/begin", next)).ok);
    assert((await staff("/schema/confirm", next)).ok);
  }
  await activate(expanded, 2);
  const fields = expanded.walks.fields;
  await activate({ walks: { ...walks, fields: { ...fields, duration: { type: "number" } } } }, 3);
  const changed = { walks: { ...walks, fields: { ...fields, minutes: { type: "number" } } } };
  const unknown = await staff("/schema/prepare", { content: changed });
  expect(unknown.status).toBe(409);
  expect((await staff("/schema/prepare?existing=1", { content: changed })).status).toBe(409);
  await activate(expanded, 4);
  expect(await (await staff("/content")).json()).toEqual({ ...content, collections: expanded });
});

it("keeps old pages on their own fields while staff follow the confirmed release", async () => {
  const { staff, client } = await launch();
  const original = await (await staff("/schema/prepare", { content: content.collections })).text();
  const revision = await (await staff("/schema/prepare", { content: expanded })).text();
  expect(await (await staff("/content")).json()).toEqual(content);
  const next = { deployment: 2, version: "new-calendar", revision };
  const activate = () => staff("/schema/confirm", next);
  expect((await staff("/schema/begin", next)).status).toBe(200);
  expect((await staff("/content")).status).toBe(503);
  expect((await client(revision).contentList("walks", {})).items).toEqual([]);
  expect((await activate()).status).toBe(200);
  expect((await activate()).status).toBe(200);
  expect(await (await staff("/content")).json()).toMatchObject({ collections: expanded });
  const fields = "?field=title&field=distance";
  const data = { title: "Harbour Loop", distance: 4.5 };
  const saved = await (
    await staff("/content/walks" + fields, { locale: "en", data })
  ).json<Change>();
  assert(saved.status === "saved");
  const { id, version, locale } = saved.draft;
  const publish = await staff(`/content/walks/${id}/publish${fields}`, { id, locale, version });
  expect(await publish.json()).toMatchObject({ status: "saved" });
  const rollback = { deployment: 3, version: "old-calendar", revision: original };
  expect((await staff("/schema/begin", rollback)).status).toBe(200);
  expect((await staff("/schema/confirm", rollback)).status).toBe(200);
  expect((await activate()).status).toBe(409);
  expect(await (await staff("/content")).json()).toEqual(content);
  for (const site of [client(), client(original)]) {
    expect((await site.contentGet("walks", id, {}))?.data).toEqual({ title: data.title });
  }
  expect((await client(revision).contentGet("walks", id, {}))?.data).toEqual(data);
});

it("allows a corrected release after cancellation without a delayed switch closing the editor", async () => {
  const { staff } = await launch();
  const revision = await (await staff("/schema/prepare", { content: expanded })).text();
  const plan = { deployment: 2, version: "first", revision };
  expect((await staff("/schema/begin", plan)).status).toBe(200);
  expect((await staff("/schema/cancel", plan)).status).toBe(200);
  expect((await staff("/schema/begin", plan)).status).toBe(409);
  expect((await staff("/schema/confirm", plan)).status).toBe(409);
  expect((await staff("/content")).status).toBe(200);
  const corrected = { ...plan, version: "second" };
  expect((await staff("/schema/begin", corrected)).status).toBe(200);
  expect((await staff("/schema/confirm", corrected)).status).toBe(200);
  expect((await staff("/schema/cancel", corrected)).status).toBe(409);
  expect(await (await staff("/content")).json()).toMatchObject({ collections: expanded });
});

it("rejects unknown rollback targets and incompatible fields before exposing a revision", async () => {
  const { staff, client } = await launch();
  const edit = { content: expanded };
  expect((await staff("/schema/prepare", edit, "invalid")).status).toBe(401);
  expect((await staff("/schema/prepare?existing=1", edit)).status).toBe(409);
  expect((await staff("/schema/prepare", { ...edit, modules: {} })).status).toBe(400);
  const invalid = { ...walks, fields: { title: { type: "number" } } };
  expect((await staff("/schema/prepare", { content: { walks: invalid } })).status).toBe(400);
  await expect(client("0".repeat(64)).contentList("walks", {})).rejects.toThrow(
    /not been prepared/u,
  );
  expect(await (await staff("/content")).json()).toEqual(content);
});

it("recognizes the original build when its installation binding reordered field keys", async () => {
  const detail = { type: "text" } as const;
  const { staff, client } = await launch({
    ...content,
    collections: { walks: { ...walks, fields: { detail, title } } },
  });
  const config = { content: { walks: { ...walks, fields: { title, detail } } } };
  const original = await staff("/schema/prepare?existing=1", config);
  expect(original.status).toBe(200);
  const id = await original.text();
  expect((await client(id).contentList("walks", {})).items).toEqual([]);
});

it("keeps the editor on the same fields while a workflow-only release is pending", async () => {
  const { staff } = await launch(content, true);
  const first = { deployment: 1, version: "initial-workflow" };
  expect((await staff("/schema/begin", first)).ok).toBe(true);
  expect(await (await staff("/content")).json()).toEqual(content);
  expect((await staff("/schema/confirm", first)).ok).toBe(true);

  const revision = await (await staff("/schema/prepare", { content: expanded })).text();
  const edit = { deployment: 2, version: "expanded", revision };
  expect((await staff("/schema/begin", edit)).ok).toBe(true);
  expect((await staff("/content")).status).toBe(503);
  expect((await staff("/schema/confirm", edit)).ok).toBe(true);
  const workflow = { deployment: 3, version: "shorter-offer", revision };
  expect((await staff("/schema/begin", workflow)).ok).toBe(true);
  expect(await (await staff("/content")).json()).toMatchObject({ collections: expanded });
  expect((await staff("/schema/cancel", workflow)).ok).toBe(true);
  expect((await staff("/schema/begin", workflow)).status).toBe(409);
  expect(await (await staff("/content")).json()).toMatchObject({ collections: expanded });
});
