import assert from "node:assert/strict";
import { test } from "node:test";

import { z } from "zod";

import { installDispatch } from "../../src/dispatch.ts";

const metadata = z.object({ bindings: z.array(z.looseObject({ name: z.string() })) });
const registration = z.object({ class_name: z.string(), script_name: z.string() });

await test("managed workflow hosts have separate loaders, code and Runtime namespaces", async (t) => {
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
      ticketBucketName: "tickets",
      production: { sites: "live-sites", runtimes: "live-runtimes" },
      preview: { sites: "test-sites", runtimes: "test-runtimes" },
      workflowCode: { production: "live-code", preview: "test-code" },
    },
    {
      dispatcher: "dispatcher",
      gateway: "gateway",
      ingress: "ingress",
      outbound: "outbound",
      workflowHost: "host",
    },
  );
  for (const [environment, prefix] of [
    ["production", "live"],
    ["preview", "test"],
  ] as const) {
    const name = "private-workflows-" + environment;
    const host = scripts.get(name);
    assert.ok(host);
    assert.deepEqual(workflows.get(name), { class_name: "DynamicWorkflow", script_name: name });
    const bindings = Object.fromEntries(host.bindings.map((binding) => [binding.name, binding]));
    assert.deepEqual(bindings.WORKFLOW_CODE, {
      name: "WORKFLOW_CODE",
      type: "r2_bucket",
      bucket_name: prefix + "-code",
    });
    assert.deepEqual(bindings.RUNTIMES, {
      name: "RUNTIMES",
      type: "dispatch_namespace",
      namespace: prefix + "-runtimes",
      ...(environment === "preview" && { outbound: { worker: { service: "private-outbound" } } }),
    });
    assert.deepEqual(bindings.LOADER, { name: "LOADER", type: "worker_loader" });
    assert.deepEqual(bindings.WORKFLOWS, {
      name: "WORKFLOWS",
      type: "workflow",
      workflow_name: name,
      class_name: "DynamicWorkflow",
    });
  }
});
