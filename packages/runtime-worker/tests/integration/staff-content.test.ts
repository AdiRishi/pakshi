import type { Change, Decision, Draft, Fields, Revision, Write } from "@repo/content-contract";
import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { assert, expect, it } from "vitest";

import Runtime, { SiteApi } from "../../src/index.ts";
import { memoryQueue, siteClient } from "../client.ts";

const title = { type: "text", required: true, localized: true } as const;
const walk: Write = { locale: "fr", data: { title: "Le port" } };

async function start(fields: Fields = { title }) {
  const context = createExecutionContext();
  const bindings = {
    DB: env.DB,
    FILES: env.FILES,
    LIMITER: env.LIMITER,
    JOBS: memoryQueue().queue,
    CONFIG: {
      content: {
        id: "content",
        defaultLocale: "en",
        locales: ["en", "fr"],
        collections: { walks: { publishing: true, fields } },
      },
    } as const,
    RUN_ID: "walks",
    STAFF_TOKEN: "host-token",
    MODE: "simulated",
  };
  const runtime = new Runtime(context, bindings);
  const site = siteClient(new SiteApi(context, bindings));
  const auth = { Authorization: "Bearer host-token" };
  const response = await runtime.fetch(
    new Request("https://staff/initialize", { method: "POST", headers: auth }),
  );
  assert(response.ok);
  function staff(
    path: string,
    body?: Write | Decision,
    {
      permissions = ["content.edit", "content.publish"],
      shown = Object.keys(fields),
    }: {
      permissions?: readonly string[];
      shown?: readonly string[];
    } = {},
  ) {
    const url = new URL("https://staff/content/walks" + path);
    if (body) {
      for (const name of shown) url.searchParams.append("field", name);
    }
    return runtime.fetch(
      new Request(url, {
        headers: {
          ...auth,
          "Content-Type": "application/json",
          "X-Pakshi-Staff": "operator:club",
          "X-Pakshi-Permissions": JSON.stringify(permissions),
        },
        method: body === undefined ? "GET" : "POST",
        body: body === undefined ? null : JSON.stringify(body),
      }),
    );
  }
  return { runtime, site, staff, auth };
}

it("exposes only the enabled module", async () => {
  const { runtime, auth, staff } = await start();
  const modules = await runtime.fetch(new Request("https://staff/modules", { headers: auth }));
  expect(await modules.json()).toMatchObject({ modules: ["content"] });
  const forms = new Request("https://staff/api/forms/list", { method: "POST", headers: auth });
  expect((await runtime.fetch(forms)).status).toBe(404);
  expect((await staff("?locale=fr&cursor=invalid")).status).toBe(400);
});

it("attributes a draft to the verified managed operator and rejects an actor in the body", async () => {
  const { staff } = await start();
  const forged = { ...walk, actor: "operator:other" };
  const spoof = await staff("", forged);
  expect(spoof.status).toBe(400);
  const saved = await (await staff("", walk)).json<Change>();
  assert(saved.status === "saved");
  const history = await staff("/" + saved.draft.id + "/history?locale=fr");
  expect(await history.json<Revision[]>()).toMatchObject([
    { actor: "operator:club", action: "save", data: { title: "Le port" } },
  ]);
});

it("publishes only the addressed entry and only with delegated publication rights", async () => {
  const { staff, site } = await start();
  const saved = await (await staff("", walk)).json<Change>();
  assert(saved.status === "saved");
  const { id, locale, version } = saved.draft;
  const input: Decision = { id, locale, version };
  const path = "/" + id + "/publish";
  expect((await staff("/another-walk/publish", input)).status).toBe(400);
  expect((await staff(path, input, { permissions: ["content.edit"] })).status).toBe(403);
  expect(await site.contentGet("walks", id, { locale })).toBeNull();
  const published = await staff(path, input, { permissions: ["content.publish"] });
  expect(await published.json()).toMatchObject({ status: "saved" });
  expect(await site.contentGet("walks", id, { locale })).toMatchObject({
    data: { title: "Le port" },
  });
});

it("rejects a refetched draft from an editor missing fields and accepts a deliberate clear", async () => {
  const { staff, site } = await start({
    title,
    distance: { type: "number" },
    note: { type: "text", localized: true },
  });
  const data = { title: "Le port", distance: 8, note: "Près du phare" };
  const created = await (await staff("", { locale: "fr", data })).json<Change>();
  assert(created.status === "saved");
  const path = "/" + created.draft.id;
  const latest = await (await staff(path + "?locale=fr")).json<Draft>();
  const { id, locale, version } = latest;
  const decision = { id, locale, version };
  const edit = { ...decision, data: { title: "Le quai" } };
  const schedule = { ...decision, at: Date.now() + 60_000 };
  for (const shown of [[], ["title"], ["title", "note", "note"], ["title", "note", "old"]]) {
    expect((await staff("", edit, { shown })).status).toBe(412);
    expect((await staff(path + "/publish", decision, { shown })).status).toBe(412);
    expect((await staff(path + "/schedule", schedule, { shown })).status).toBe(412);
  }
  expect(await (await staff(path + "?locale=fr")).json()).toEqual(latest);
  expect(await site.contentGet("walks", id, { locale })).toBeNull();
  const cleared = await staff("", edit, { shown: ["note", "distance", "title"] });
  const result = await cleared.json<Change>();
  assert(result.status === "saved");
  expect(result.draft.data).toEqual({ title: "Le quai" });
});
