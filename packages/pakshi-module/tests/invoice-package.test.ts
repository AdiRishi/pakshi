import { expect, it } from "vitest";

import { runWithProvider } from "./support/packed-provider.ts";

it("recovers a registration through an independently packed provider on a direct payment site", async () => {
  const output = await runWithProvider(
    "registry.ts",
    "document-registry",
    `
    import { defineSite } from "pakshi";
    import { createSiteWorker } from "pakshi/worker";
    import { registry } from "document-registry";
    const site = defineSite({
      name: "Wool", languages: ["en-GB"], timeZone: "Europe/London", data: {},
      email: { from: "hello@wool.example" },
      payments: { currencies: { GBP: "stripe" }, invoiceProvider: registry },
    });
    const worker = createSiteWorker({ site, handler: { fetch: () => new Response() } });
    const env = { PAKSHI: { fetch: async () => new Response() } };
    const submission = "workshop";
    const document = { number: "I-17", buyer: { kind: "business", name: "Wool" } };
    const results = [];
    for (const request of [{ submission }, { submission, document }, { submission }]) {
      const body = JSON.stringify({
        handler: "provider:invoice.registry", input: { request, secrets: { REGISTRY_KEY: "sample" } },
        run: null, pressedBy: null,
      });
      const sent = new Request("https://wool.example/pakshi/handle", { method: "POST", body });
      results.push(await (await worker.fetch(sent, env, { from: "pakshi" })).json());
    }
    console.log(JSON.stringify(results));
  `,
  );
  expect(JSON.parse(output)).toEqual([
    { ok: { status: "absent" } },
    { ok: { status: "pending" } },
    { ok: { status: "accepted", registration: { number: "R-I-17", code: "Wool" } } },
  ]);
}, 30_000);
