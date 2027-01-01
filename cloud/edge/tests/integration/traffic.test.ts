import { createHmac } from "node:crypto";

import { minute } from "@repo/definition/time";
import { env } from "cloudflare:workers";
import { expect, it, vi } from "vitest";

import { visit } from "../../src/visitors.ts";
import { fakeNamespace } from "../namespace.ts";
import { openWalks } from "../walks.ts";

const served = (_: Request, privileged: boolean, limits?: DynamicDispatchLimits) =>
  Response.json({ privileged, limits });
const first = "p--" + "1".repeat(32);
const second = "p--" + "2".repeat(32);
const orphan = "p--" + "3".repeat(32);
const site = "https://tea.sites.example";
const edge = {
  ...env,
  TRAFFIC: "pilot",
  SITES_DOMAIN: "sites.example",
  SITES: fakeNamespace({
    "try-tea": served,
    "try-coffee": served,
    "try-lake": served,
    "try-club": served,
  }),
  PREVIEWS: fakeNamespace({ [`try-${first}`]: served, [`try-${second}`]: served }),
  RUNTIMES: fakeNamespace({ "try-club--pakshi": served }),
} as const;

function pool(limit: number): RateLimit {
  const keys = new Map<string, number>();
  return {
    async limit({ key }) {
      const count = keys.get(key) ?? 0;
      keys.set(key, count + 1);
      return { success: count < limit };
    },
  };
}

// Miniflare resets every counter on the wall-clock minute, including during a test.
async function beginBurst() {
  const remaining = minute - (Date.now() % minute);
  if (remaining < 2000) await new Promise((resolve) => setTimeout(resolve, remaining + 10));
}

const open =
  (changes: Partial<Parameters<typeof visit>[1]> = {}) =>
  (url: string, init?: RequestInit) =>
    visit(new Request<unknown, {}>(url, init), { ...edge, ...changes });

it("shares the live burst across aliases, including retries, without stopping another project", async () => {
  await beginBurst();
  const ask = open();
  await env.DIRECTORY.put("domain:tea.example", "tea");
  for (let i = 0; i < 600; ++i) {
    const response = await ask(i % 2 === 0 ? "https://tea.example/" : site);
    expect(response.status).toBe(200);
    await response.arrayBuffer();
  }
  for (const url of [site, "https://tea.example/"]) {
    const response = await ask(url);
    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("60");
  }
  expect((await ask("https://coffee.sites.example/")).status).toBe(200);
  await vi.waitFor(async () =>
    expect(await (await env.BUILDS.get("traffic/tea/live"))?.json()).toMatchObject({
      kind: "visitor",
      refused: true,
    }),
  );
});

it("pools every preview of the same parent and keeps live traffic separate", async () => {
  await beginBurst();
  const ask = open();
  for (const name of [first, second]) {
    await env.BUILDS.put(`previews/${name}/until`, String(Date.now() + 60_000));
    await env.BUILDS.put(`previews/${name}/parent`, "lake");
  }
  for (let i = 0; i < 120; ++i) {
    const response = await ask(`https://${i % 2 ? first : second}.sites.example/`);
    expect(response.status).toBe(200);
    await response.arrayBuffer();
  }
  expect((await ask(`https://${first}.sites.example/`)).status).toBe(429);
  expect((await ask(`https://${second}.sites.example/`)).status).toBe(429);
  expect((await ask("https://lake.sites.example/")).status).toBe(200);
});

it("keeps bounded, unprivileged capacity for built-in routes without accepting invented paths", async () => {
  const site = "https://club.sites.example";
  const studio = "https://club--studio.sites.example";
  const ask = open({ LIVE_BURST: pool(1) });
  const strict = { privileged: false, limits: { cpuMs: 100, subRequests: 50 } };
  const runtime = { privileged: false, limits: { cpuMs: 30_000, subRequests: 2_000 } };
  expect(await (await ask(site)).json()).toEqual(strict);
  for (const path of [
    "/checkout",
    "/pakshi/checkout/made-up",
    "/pakshi/webhooks/stripe",
    "/pakshi/webhooks/stripe/extra",
    "/staff/call",
  ]) {
    expect((await ask(site + path, { headers: { "Stripe-Signature": "forged" } })).status).toBe(
      429,
    );
  }
  const post = { method: "POST" };
  const auth = { headers: { Authorization: "Bearer unverified" } };
  for (const [url, init, expected] of [
    [site + "/pakshi/checkout/" + "a".repeat(40), {}, strict],
    [site + "/pakshi/webhooks/stripe", post, strict],
    [site + "/pakshi/hooks/shop", post, strict],
    [site + "/pakshi/sign-in/code", post, strict],
    [studio, {}, runtime],
    [studio + "/staff/sign-in", post, runtime],
    [studio + "/staff/call", post, runtime],
    [studio + "/deploy/backup", auth, runtime],
    [studio + "/deploy/sign-in", { ...auth, ...post }, runtime],
  ] as const) {
    expect(await (await ask(url, init)).json()).toEqual(expected);
    expect((await ask(url, init)).status).toBe(429);
  }
});

it("reserves the Google return for recovery after the visitor pool fills", async () => {
  const ask = open({ LIVE_BURST: pool(2) });
  const callback = site + "/pakshi/auth/callback/google?state=trial&code=example";
  await ask(site);
  await ask(site);
  expect((await ask(callback, { method: "POST" })).status).toBe(429);
  expect((await ask(site + "/pakshi/sign-in/google", { method: "POST" })).status).toBe(200);
  const returned = await ask(callback);
  expect(returned.status).toBe(200);
  expect(await returned.json()).toMatchObject({ privileged: false });
  expect((await ask(callback)).status).toBe(429);
});

it("keeps Turnstile available for email sign-in during a visitor burst", async () => {
  const ask = open({ LIVE_BURST: pool(2) });
  await ask(site);
  await ask(site);
  expect((await ask(site + "/pakshi/turnstile", { method: "POST" })).status).toBe(429);
  expect((await ask(site + "/pakshi/turnstile.js")).status).toBe(200);
  expect((await ask(site + "/pakshi/turnstile")).status).toBe(200);
  expect((await ask(site + "/pakshi/turnstile")).status).toBe(429);
  expect((await ask(site + "/pakshi/sign-in", { method: "POST" })).status).toBe(200);
});

it("reports observed bursts without refusing requests or lowering private compute", async () => {
  const ask = open({ TRAFFIC: "observe", LIVE_BURST: pool(0) });
  expect(await (await ask("https://lake.sites.example")).json()).toMatchObject({
    limits: { cpuMs: 5000, subRequests: 500 },
  });
  await vi.waitFor(async () =>
    expect(await (await env.BUILDS.get("traffic/lake/live"))?.json()).toMatchObject({
      kind: "visitor",
      refused: false,
    }),
  );
});

it("keeps an unconfigured pilot pending and never acknowledges a dropped callback", async () => {
  const broken = { ...edge };
  Reflect.deleteProperty(broken, "TRAFFIC");
  const notice = new Request<unknown, {}>(site + "/pakshi/webhooks/stripe", { method: "POST" });
  expect((await visit(notice.clone(), broken)).status).toBe(503);
  const missing = { ...edge };
  Reflect.deleteProperty(missing, "LIVE_BURST");
  expect((await visit(notice, missing)).status).toBe(503);
  await env.BUILDS.put(`previews/${orphan}/until`, String(Date.now() + 60_000));
  expect((await open()(`https://${orphan}.sites.example`)).status).toBe(503);
});

it("pauses only ordinary visits until the exception expires", async () => {
  const at = Date.now();
  using now = vi.spyOn(Date, "now").mockReturnValue(at);
  await env.BUILDS.put(
    "traffic/coffee/policy",
    JSON.stringify({ choice: "paused", expires: at + 1000 }),
  );
  const ask = open({ TRAFFIC: "observe" });
  const url = "https://coffee.sites.example/";
  expect((await ask(url)).status).toBe(503);
  expect((await ask(url + "pakshi/webhooks/stripe", { method: "POST" })).status).toBe(200);
  expect((await ask(url + "pakshi/auth/callback/google?error=access_denied")).status).toBe(200);
  now.mockReturnValue(at + 1000);
  expect((await ask(url)).status).toBe(200);
});

it("lets a buyer finish opening checkout and verifies notices in Runtime during a visitor burst", async () => {
  const shop = await openWalks(pool(2));
  await shop.publishMaps();
  await shop.call("stock.count", {
    once: "maps",
    changes: [{ product: "1", variant: "1", revision: 0, from: 0, to: 10 }],
  });
  const started = await shop.ask("/buy", { method: "POST" });
  const url = await started.text();
  expect(url).toContain("/pakshi/checkout/");
  const cookie = started.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");
  expect((await shop.ask("/me")).status).toBe(401);
  expect((await shop.ask("/me")).status).toBe(429);
  const checkout = await shop.ask(url, { headers: { cookie } });
  expect(checkout.status).toBe(200);
  expect(await checkout.text()).toContain("Map");
  const body = JSON.stringify({
    type: "checkout.session.completed",
    data: { object: { metadata: {} } },
  });
  const time = Math.floor(Date.now() / 1000);
  const signature = createHmac("sha256", "fixture").update(`${time}.${body}`).digest("hex");
  const send = (value: string) =>
    shop.ask("/pakshi/webhooks/stripe", {
      method: "POST",
      body,
      headers: { "Stripe-Signature": `t=${time},v1=${value}` },
    });
  expect((await send("wrong")).status).toBe(400);
  expect((await send(signature)).status).toBe(200);
  expect((await send(signature)).status).toBe(429);
});

it("keeps bounded recovery capacity during a policy read failure", async () => {
  const ask = open({
    SITES: fakeNamespace({ "try-river": served }),
    LIVE_BURST: pool(1),
  });
  using bucket = vi.spyOn(env.BUILDS, "get");
  bucket.mockRejectedValue(new Error("Bucket unavailable"));
  const url = "https://river.sites.example";
  expect((await ask(url)).status).toBe(503);
  expect((await ask(url + "/pakshi/sign-in")).status).toBe(200);
  expect((await ask(url + "/pakshi/sign-in")).status).toBe(429);
});
