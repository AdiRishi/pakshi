import type { Change, ContentConfig, Decision, Revision, Write } from "@repo/content-contract";
import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { assert, expect, it } from "vitest";

import Runtime, { SiteApi } from "../../src/index.ts";

const content: ContentConfig = {
  id: "content",
  defaultLocale: "en",
  locales: ["en", "fr"],
  collections: {
    walks: {
      publishing: true,
      fields: { title: { type: "text", required: true, localized: true } },
    },
  },
};

const walk: Write = { locale: "fr", data: { title: "Le port" } };

async function start() {
  const context = createExecutionContext();
  const bindings = {
    DB: env.DB,
    CONFIG: { content },
    RUN_ID: "walks",
    STAFF_TOKEN: "host-token",
    MODE: "simulated",
  };
  const runtime = new Runtime(context, bindings);
  const site = new SiteApi(context, bindings);
  const auth = { Authorization: "Bearer host-token" };
  const response = await runtime.fetch(
    new Request("https://staff/initialize", { method: "POST", headers: auth }),
  );
  assert(response.ok);
  function staff(
    path: string,
    body?: Write | Decision,
    permissions = ["content.edit", "content.publish"],
  ) {
    return runtime.fetch(
      new Request("https://staff/content/walks" + path, {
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

it("exposes the enabled module without a Forms installation", async () => {
  const { runtime, auth, staff } = await start();
  const modules = await runtime.fetch(new Request("https://staff/modules", { headers: auth }));
  expect(await modules.json()).toEqual(["content"]);
  const forms = await runtime.fetch(new Request("https://staff/forms", { headers: auth }));
  expect(forms.status).toBe(404);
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
  expect((await staff(path, input, ["content.edit"])).status).toBe(403);
  expect(await site.contentGet("walks", id, { locale })).toBeNull();
  const published = await staff(path, input, ["content.publish"]);
  expect(await published.json()).toMatchObject({ status: "saved" });
  expect(await site.contentGet("walks", id, { locale })).toMatchObject({
    data: { title: "Le port" },
  });
});
