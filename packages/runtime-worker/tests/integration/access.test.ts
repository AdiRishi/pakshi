import type { FormsConfig } from "@repo/forms-contract";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import runtime, { SiteApi } from "../../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
    }
  }
}

const config: FormsConfig = {
  id: "forms",
  definitions: {
    enquiry: {
      controls: ["integer"],
      required: { places: "integer" },
      initialQuestions: [{ id: "places", label: "How many places?", control: "integer" }],
    },
  },
};

async function start(options = config) {
  const bindings = { DB: env.DB, CONFIG: options, RUN_ID: "walks", STAFF_TOKEN: "test-staff" };
  const initialize = await runtime.fetch(
    new Request("https://staff/initialize", {
      method: "POST",
      headers: { Authorization: "Bearer test-staff" },
    }),
    bindings,
  );
  expect(initialize.ok).toBe(true);
  const context = createExecutionContext();
  return { bindings, context, site: new SiteApi(context, bindings) };
}

const input = { revision: 1, idempotencyKey: "first", answers: { places: 5 } };

it("requires a credential issued by this Runtime before accepting the first attempt", async () => {
  const { site } = await start();
  const stale = crypto.randomUUID();
  expect(await site.submit("enquiry", input, stale)).toEqual({ status: "forbidden" });
  const guest = await site.guest(stale);
  expect(await site.submit("enquiry", input, guest)).toMatchObject({ status: "accepted" });
});

it("recognizes the same guest after reinitialization and returns the original receipt", async () => {
  const { site } = await start();
  const guest = await site.guest();
  const accepted = await site.submit("enquiry", input, guest);
  expect(accepted).toMatchObject({ status: "accepted" });
  const restarted = await start();
  const credential = await restarted.site.guest(guest);
  expect(await restarted.site.submit("enquiry", input, credential)).toEqual(accepted);
});

it("keeps the staff inbox off the Site Worker binding even with a staff token", async () => {
  const { bindings, site } = await start();
  const request = new Request("https://staff/submissions", {
    headers: { Authorization: "Bearer test-staff" },
  });
  expect((await runtime.fetch(request, bindings)).status).toBe(200);
  expect(site.fetch(request).status).toBe(404);
});

it("keeps the delivery status of an earlier enquiry after notifications are disabled", async () => {
  const { site, context } = await start({ ...config, notify: "duty" });
  const saved = await site.submit("enquiry", input, await site.guest());
  if (saved.status !== "accepted") throw new Error(saved.status);
  await waitOnExecutionContext(context);

  const { bindings } = await start();
  const result = await runtime.fetch(
    new Request(`https://staff/submissions/${saved.receipt}`, {
      headers: { Authorization: "Bearer test-staff" },
    }),
    bindings,
  );
  expect(await result.json()).toMatchObject({ notification: { status: "sent" } });
});
