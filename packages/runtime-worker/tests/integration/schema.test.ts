import type { RuntimeConfig } from "@repo/module-plan";
import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import Runtime from "../../src/index.ts";

const bookings = {
  label: "Bookings",
  fields: { contact: "text" },
  managed: { leader: "text" },
} as const;
const walks = { publishing: true, fields: { title: { type: "text" } } } as const;
const content = {
  id: "content",
  locales: ["en"],
  defaultLocale: "en",
  collections: { walks },
} as const;
const data = { id: "data", collections: { bookings } } as const;
const secret = crypto.randomUUID();

function initialize(config: RuntimeConfig) {
  const runtime = new Runtime(createExecutionContext(), {
    DB: env.DB,
    CONFIG: { auth: { id: "auth" }, ...config },
    RUN_ID: "local",
    STAFF_TOKEN: "operator-token",
    SITE_AUTH_SECRET: secret,
    SITE_ORIGIN: "http://localhost",
    MODE: "simulated",
  });
  return runtime.fetch(
    new Request("https://staff/initialize", {
      method: "POST",
      headers: { Authorization: "Bearer operator-token" },
    }),
  );
}

it("reports the rejected field and lets the author correct the entire edit before any collection changes", async () => {
  expect((await initialize({ data, content })).status).toBe(200);
  const candidate = await initialize({
    data: { ...data, collections: { bookings: { ...bookings, managed: { estimate: "integer" } } } },
    content: {
      ...content,
      collections: { walks: { ...walks, fields: { title: { type: "number" } } } },
    },
  });
  expect(candidate.status).toBe(400);
  expect(await candidate.text()).toMatch(/walks\.title.*pakshi dev --fresh/u);
  const corrected = await initialize({
    data: { ...data, collections: { bookings: { ...bookings, managed: { estimate: "text" } } } },
    content,
  });
  expect(corrected.status).toBe(200);
  const incompatible = await initialize({
    data: { ...data, collections: { bookings: { ...bookings, fields: { contact: "date" } } } },
    content,
  });
  expect(incompatible.status).toBe(400);
  expect(await incompatible.text()).toMatch(/bookings\.contact.*pakshi dev --fresh/u);
});
