import assert from "node:assert/strict";
import { test } from "node:test";

import { z } from "zod";

import { installDispatch } from "../../src/dispatch.ts";

const metadata = z.object({ bindings: z.array(z.looseObject({ name: z.string() })) });
const registration = z.object({ class_name: z.string(), script_name: z.string() });

await test("the shared Workers can reach only what they need", async (t) => {
  const scripts = new Map<string, z.infer<typeof metadata>>();
  const workflows = new Map<string, z.infer<typeof registration>>();
  const success = (result: z.core.util.JSONType) => Response.json({ success: true, result });
  const send: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const [, kind, area, name] = new URL(request.url).pathname
      .replace("/client/v4/accounts/account", "")
      .split("/");
    if (kind === "workers" && area === "workers") return success({ tags: ["private"] });
    if (kind === "workers" && area === "scripts" && name) {
      if (new URL(request.url).pathname.endsWith("/subdomain")) return success({});
      const form = init?.body;
      assert.ok(form instanceof FormData);
      scripts.set(name, metadata.parse(JSON.parse(z.string().parse(form.get("metadata")))));
      return success({});
    }
    if (kind === "workflows" && area) {
      if (request.method === "PUT") workflows.set(area, registration.parse(await request.json()));
      const registered = workflows.get(area);
      return registered
        ? success({ name: area, ...registered })
        : Response.json({ success: false, errors: [{ code: 10200 }] }, { status: 404 });
    }
    throw new Error("Unexpected Cloudflare operation.");
  };
  t.mock.method(globalThis, "fetch", send);
  await installDispatch(
    { accountId: "account", token: "test" },
    {
      name: "private",
      address: "private-site-*.team.workers.dev",
      ingresses: [],
      bucketName: "releases",
      sites: "sites",
      runtimes: "runtimes",
      workflowCode: "code",
    },
    { dispatcher: "dispatcher", gateway: "gateway", ingress: "ingress", workflowHost: "host" },
  );
  const name = "private-workflows";
  assert.deepEqual(workflows.get(name), { class_name: "DynamicWorkflow", script_name: name });
  // The Worker that every visitor reaches has no way to a Runtime.
  assert.deepEqual(
    scripts.get("private-dispatch")?.bindings.map((binding) => binding.name),
    ["SITE_ADDRESS", "ROUTES", "SITES"],
  );
});
