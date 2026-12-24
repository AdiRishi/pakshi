import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import { makeTestPayments } from "../../src/index.ts";
import { audio, config, confirm, setup } from "../fixture.ts";

it("recovers one opaque managed checkout across concurrent starts and Worker restarts", async () => {
  const { open } = await setup();
  const [{ session, url }, duplicate] = await Promise.all([open(), open()]);
  expect(duplicate.session).toEqual(session);
  const restarted = makeTestPayments(config);
  expect(await restarted.provider.find(audio)).toEqual(session);
  expect(await restarted.provider.read(audio, session.id)).toEqual(session);
  const action = new URL(url);
  expect(action.origin).toBe("https://pay.example");
  expect(action.pathname).toMatch(/^\/projects\/walks\/staff\/test-payments\/[a-f0-9]{64}$/u);
  expect(url).not.toContain(audio.checkoutId);
  expect(url).not.toContain(session.id);
  expect(action.search).toBe("");
  expect(action.hash).toBe("");
});

it("binds the payable link to the merchant, environment, and original terms", async () => {
  const { provider, open, notify } = await setup();
  const { session, url } = await open();
  for (const changes of [
    { title: "Another walk" },
    { amount: 500 },
    { currency: "USD" },
    { returnUrl: "https://walks.example/other" },
    { createdAt: audio.createdAt + 1 },
  ]) {
    const changed = { ...audio, ...changes };
    await expect(provider.start(changed)).rejects.toThrow(Error);
    await expect(provider.read(changed, session.id)).rejects.toThrow(Error);
    expect(await provider.find(changed)).toBeNull();
  }
  await expect(provider.read(audio, "other")).rejects.toThrow(Error);
  for (const another of [
    await setup({ merchant: "Another club" }),
    await setup({ db: env.OTHER }),
  ]) {
    expect(await another.provider.find(audio)).toBeNull();
    expect((await another.fetch(new Request(url), notify)).status).toBe(404);
    expect((await another.fetch(confirm(url, "pay"), notify)).status).toBe(404);
  }
  expect(await provider.read(audio, session.id)).toEqual(session);
});

it("offers only hosted payments for the configured currencies and a trusted return address", async () => {
  const { provider } = await setup({ currencies: ["GBP"] });
  expect(provider.capabilities).toEqual([{ currency: "GBP", presentation: "hosted" }]);
  for (const change of [
    { presentation: "embedded" as const },
    { currency: "USD" },
    { amount: 0 },
    { amount: 5.5 },
    { amount: Number.MAX_SAFE_INTEGER + 1 },
    { returnUrl: "https://walks.example.other/paid" },
    { returnUrl: "https://credentials@walks.example/paid" },
    { returnUrl: "http://walks.example/paid" },
    { returnUrl: "blob:https://walks.example/file" },
    { returnUrl: "//other.example/paid" },
  ]) {
    expect(await provider.start({ ...audio, ...change })).toEqual({ status: "rejected" });
  }
  expect(await provider.find(audio)).toBeNull();
});

it("keeps checkout on its own trusted host and supports local loopback ports", async () => {
  for (const change of [
    { origin: config.siteOrigin },
    { origin: "http://pay.example" },
    { siteOrigin: "http://walks.example" },
    { origin: "https://pay.example/subpath" },
    { origin: "https://user@pay.example" },
    { basePath: "//other.example/" },
    { basePath: "/projects/../" },
  ]) {
    expect(() => makeTestPayments({ ...config, ...change })).toThrow(Error);
  }
  const local = await setup({
    origin: "http://127.0.0.1:5000",
    siteOrigin: "http://localhost:3000",
    basePath: "/",
  });
  const request = { ...audio, returnUrl: "http://localhost:3000/account" };
  const { url } = await local.open(request);
  expect(url).toMatch(/^http:\/\/127\.0\.0\.1:5000\/test-payments\//u);
  const response = await local.fetch(confirm(url, "pay"), local.notify);
  expect(response.status).toBe(303);
  expect(response.headers.get("location")).toBe(request.returnUrl);
});

it("shows the simulated merchant's terms without exposing references or collecting credentials", async () => {
  const { open, fetch, notify, provider } = await setup({ merchant: "Birds & Boats <Club>" });
  const request = { ...audio, title: "Map </bdi><script>alert(1)</script>" };
  const { session, url } = await open(request);
  const response = await fetch(new Request(url), notify);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(response.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
  const page = await response.text();
  expect(page).toContain("Test payment");
  expect(page).toContain("simulated");
  expect(page).toContain("Birds &amp; Boats &lt;Club&gt;");
  expect(page).toContain("Map &lt;/bdi&gt;&lt;script&gt;");
  expect(page).toContain("£8.25");
  expect(page).toContain("GBP");
  expect(page).toContain('method="post"');
  expect(page).toContain('name="decision" value="pay"');
  expect(page).toContain('name="decision" value="cancel"');
  expect(page).not.toMatch(/<script>|<script[^>]*src=|<input|<iframe/iu);
  expect(page).not.toContain(session.id);
  expect(page).not.toContain(audio.checkoutId);
  expect(page).not.toContain(audio.returnUrl);
  expect(await provider.read(request, session.id)).toEqual(session);
});

it.each([
  ["JPY", 825, "¥825 "],
  ["KWD", 825, "0.825"],
  ["GBP", Number.MAX_SAFE_INTEGER, "90,071,992,547,409.91"],
] as const)("shows exact %s minor units", async (currency, amount, formatted) => {
  const { open, fetch, notify } = await setup();
  const { url } = await open({ ...audio, currency, amount });
  const page = await (await fetch(new Request(url), notify)).text();
  expect(page).toContain(currency);
  expect(page).toContain(formatted);
});

it("only accepts the exact hosted decision on a same-origin form POST", async () => {
  const { open, fetch, notify, provider } = await setup();
  const { url, session } = await open();
  for (const request of [
    new Request(url + "?decision=pay"),
    new Request(url.slice(0, url.lastIndexOf("/") + 1) + session.id),
    new Request(url.replace("/projects/walks/staff/", "/")),
    new Request(url.replace(config.origin, config.siteOrigin)),
    new Request(url, { method: "PUT" }),
    new Request(url, { method: "POST", body: new URLSearchParams({ decision: "pay" }) }),
    new Request(url, {
      method: "POST",
      headers: { Origin: config.siteOrigin },
      body: new URLSearchParams({ decision: "pay" }),
    }),
    new Request(url, {
      method: "POST",
      headers: { Origin: config.origin },
      body: "decision=pay",
    }),
    ...[
      "",
      "decision=decline",
      "decision=pay&decision=cancel",
      "decision=pay&amount=1",
      "decision=pay&returnUrl=https://other.example/",
    ].map(
      (body) =>
        new Request(url, {
          method: "POST",
          headers: { Origin: config.origin },
          body: new URLSearchParams(body),
        }),
    ),
  ]) {
    expect((await fetch(request, notify)).status).toBeGreaterThanOrEqual(400);
  }
  expect(await provider.read(audio, session.id)).toEqual(session);
});

it("stops returning buyers to a former Site domain without losing a confirmed payment", async () => {
  const { open, fetch, notify, provider } = await setup();
  const { url, session } = await open();
  const changed = makeTestPayments({ ...config, siteOrigin: "https://new.example" });
  expect(await changed.provider.find(audio)).toBeNull();
  expect((await changed.fetch(confirm(url, "pay"), notify)).status).toBe(404);
  expect(await provider.read(audio, session.id)).toEqual(session);
  await fetch(confirm(url, "pay"), notify);
  expect((await changed.provider.read(audio, session.id)).status).toBe("paid");
});

it.each(["pay", "cancel"] as const)(
  "preserves the first %s decision across replays",
  async (decision) => {
    const { open, fetch, notify, provider } = await setup();
    const { session, url } = await open();
    const result = await fetch(confirm(url, decision), notify);
    expect(result.status).toBe(303);
    expect(result.headers.get("location")).toBe(audio.returnUrl);
    expect(result.headers.get("referrer-policy")).toBe("no-referrer");
    const outcome = await provider.read(audio, session.id);
    expect(outcome.status).toBe(decision === "pay" ? "paid" : "expired");
    await fetch(confirm(url, decision === "pay" ? "cancel" : "pay"), notify);
    expect(await provider.find(audio)).toEqual(outcome);
    const page = await (await fetch(new Request(url), notify)).text();
    expect(page).not.toContain("<form");
    expect(page).toContain(decision === "pay" ? "Payment complete" : "Payment cancelled");
  },
);

it("declines a payment only when the host has enabled that scenario", async () => {
  const { open, fetch, provider, notify } = await setup({ settings: { payment: "declined" } });
  const { url, session } = await open();
  await fetch(confirm(url, "pay"), notify);
  expect((await provider.read(audio, session.id)).status).toBe("expired");
  expect(await (await fetch(new Request(url), notify)).text()).toContain("Payment declined");
});

it("stops taking payment once the shop closes the session, unless the buyer paid first", async () => {
  const { open, fetch, notify, provider, events } = await setup();
  const { url, session } = await open();
  expect((await provider.expire(audio, session.id)).status).toBe("expired");
  await fetch(confirm(url, "pay"), notify);
  expect((await provider.read(audio, session.id)).status).toBe("expired");
  expect(events).toEqual([]);

  const second = { ...audio, checkoutId: crypto.randomUUID() };
  const paid = await open(second);
  await fetch(confirm(paid.url, "pay"), notify);
  expect((await provider.expire(second, paid.session.id)).status).toBe("paid");
});
