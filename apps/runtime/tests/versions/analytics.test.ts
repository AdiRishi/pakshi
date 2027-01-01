import { shopCollections } from "@repo/definition";
import { appUserHeader, type Json } from "@repo/definition/wire";
import { Database } from "@repo/module/runtime";
import type { VisitsBinding } from "@repo/visits/runtime";
import { runDurableObjectAlarm } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, expect, it, vi } from "vitest";

import { openDeployer } from "../integration/deployer.ts";
import { stockSongbooks } from "../support/orders.ts";
import { askAsSite, onSite, openAsOwner, openSite, siteOf } from "../support/studio.ts";
import { restart, run, site } from "../support/usage.ts";
import { openVisitor } from "../support/visitor.ts";

type Received = NonNullable<Parameters<VisitsBinding["collect"]>[0]>;

const school = siteOf({
  email: { from: "hello@site.example", provider: "site" },
  accounts: { join: "app", signInWith: [], fields: {} },
  pages: { signIn: "/enter" },
  collections: { enquiries: { made: "form", fields: { message: { kind: "text" } } } },
  analytics: {
    identity: "consent",
    events: { "lesson.started": { level: ["beginner", "advanced"] } },
    targets: ["enquire"],
  },
});

function bind(
  receive?: (event: Received, at: number | undefined) => void,
  explore: VisitsBinding["explore"] = async () => {
    throw new Error("No reader");
  },
) {
  const events: Received[] = [];
  const service = {
    async collect(event, _zone, at) {
      if (event) {
        events.push(event);
        receive?.(event, at);
      }
    },
    explore,
    async look() {
      throw new Error("No reader");
    },
  } satisfies VisitsBinding;
  Object.assign(env, {
    VERSION: { id: crypto.randomUUID(), tag: "", timestamp: "2026-01-01T00:00:00Z" },
    VISITS_SITE: "school",
    VISITS: service,
  });
  return events;
}

afterEach(() => {
  vi.useRealTimers();
  for (const key of ["VERSION", "VISITS", "VISITS_SITE"]) Reflect.deleteProperty(env, key);
});

function post(body: string, cookie = "", user = "", path = "/pakshi/visit") {
  const headers = new Headers({ Cookie: cookie, "Sec-Fetch-Site": "same-origin" });
  if (user)
    headers.set(
      appUserHeader,
      encodeURIComponent(
        JSON.stringify({ id: user, name: "Private", email: null, emailVerified: false }),
      ),
    );
  return onSite(path, { method: "POST", headers, body });
}

async function consent(answer: string, cookie = "") {
  const response = await post(answer, cookie, "", "/pakshi/visit/consent");
  expect(response.status).toBe(204);
  const written = response.headers.get("Set-Cookie");
  expect(written).toContain("HttpOnly");
  return written?.split(";")[0] ?? "";
}

it("links consenting history only to the verified account and isolates the next visitor", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2040, 0, 2, 12) });
  const events = bind();
  await openSite(school);
  await post("/before");
  expect(events[0]).toEqual({ page: "/before", arrival: null });
  const cookie = await consent("allow");
  await post("/monday", cookie);
  const monday = events.at(-1)?.anonymous;
  expect(monday).toBeTruthy();
  await restart(site());
  vi.setSystemTime(Date.UTC(2040, 0, 6, 12));
  await post("/friday", cookie, "external-first");
  const account = events.at(-1)?.account;
  expect(account).toBeTruthy();
  expect(events.at(-1)?.anonymous).toBe(monday);
  await post("/signed-out", cookie);
  const next = events.at(-1)?.anonymous;
  expect(next).toBeTruthy();
  expect(next).not.toBe(monday);
  expect(events.at(-1)?.account).toBeUndefined();
  await post("/shared", cookie, "external-second");
  expect(events.at(-1)?.anonymous).toBe(next);
  expect(events.at(-1)?.account).toBeTruthy();
  expect(events.at(-1)?.account).not.toBe(account);
  await consent("withdraw", cookie);
  await post("/after", cookie, "external-second");
  expect(events.at(-1)).toEqual({ page: "/after", arrival: null });
  expect(JSON.stringify(events)).not.toMatch(/external-|Private/u);
});

it("keeps delayed clicks from an ended session out of the next visitor's history", async () => {
  const events = bind();
  await openSite({
    ...school,
    pages: {},
    accounts: { join: "anyone", fields: {}, signInWith: ["email"] },
  });
  const visitor = openVisitor(await consent("allow"));
  const deployer = await openDeployer();
  async function signIn(email: string) {
    const linked = await deployer.post("/deploy/sign-in", JSON.stringify({ email }));
    const { url } = await linked.json<{ url: string }>();
    await visitor.visit("/sign-in/code", Object.fromEntries(new URL(url).searchParams));
  }
  async function view(page: string) {
    await post(page, visitor.cookie());
    return events.find((event) => "page" in event && event.page === page);
  }
  await signIn("asha@home.example");
  const first = await view("/first");
  expect(first?.account).toBeTruthy();
  const delayed = visitor.cookie();
  const click = JSON.stringify({ kind: "button.click", target: "enquire", page: "/first" });
  await visitor.visit("/sign-out", { returnTo: "/" });
  const next = await view("/next");
  expect(next?.anonymous).toBeTruthy();
  expect(next?.anonymous).not.toBe(first?.anonymous);
  expect(next?.account).toBeUndefined();
  await post(click, delayed);
  await signIn("ben@home.example");
  const second = await view("/second");
  expect(second?.account).toBeTruthy();
  expect(second?.account).not.toBe(first?.account);
  expect(second?.anonymous).toBe(next?.anonymous);
  await post(click, delayed);
  expect((await view("/again"))?.anonymous).toBe(next?.anonymous);
  expect(events.some((event) => "kind" in event && event.kind === "button.click")).toBe(false);
});

it("distinguishes a click, a rejected form and a saved enquiry and rejects fabricated events", async () => {
  const events = bind();
  await openSite(school);
  const click = { kind: "button.click", target: "enquire", page: "/groups" };
  await post(JSON.stringify({ ...click, account: "other" }));
  await post(JSON.stringify({ kind: "order.paid", order: "fake" }));
  await post(JSON.stringify({ ...click, target: "secret" }));
  await post(JSON.stringify({ ...click, page: "/pakshi/order/secret" }));
  await post(JSON.stringify(click));
  const ask = async (call: string, input: Parameters<typeof askAsSite>[1]) =>
    (await askAsSite(call, input, null, { guest: "guest" })).json();
  const submit = async (message: string) =>
    (
      await onSite("/pakshi/forms/enquiries", {
        method: "POST",
        headers: { Accept: "application/json" },
        body: new URLSearchParams({ message, "pakshi.waited": "60000" }),
      })
    ).json();
  expect(await submit("")).not.toMatchObject({ sent: true });
  expect(events).toEqual([click]);
  expect(await submit("private note")).toMatchObject({ sent: true });
  const name = "lesson.started";
  await ask("visits.track", { name: "order.paid", properties: {} });
  await ask("visits.track", { name, properties: { level: "secret" } });
  await ask("visits.track", { name, properties: { level: "beginner" } });
  await vi.waitFor(() => expect(events).toHaveLength(3));
  expect(events).toContainEqual(
    expect.objectContaining({ kind: "form.submitted", form: "enquiries" }),
  );
  expect(events).toContainEqual({ kind: "custom", name, properties: { level: "beginner" } });
  expect(JSON.stringify(events)).not.toMatch(/private|secret|fake|guest/u);
});

async function cashOrder(events: Received[]) {
  const shop = { deliverTo: ["GB"], fields: {} };
  await openSite({
    ...school,
    shop,
    collections: shopCollections(shop),
    payments: { currencies: { GBP: "stripe" } },
  });
  const owner = await openAsOwner();
  await stockSongbooks(owner, { price: 1033, postage: 395 });
  await owner.call("ways_to_pay.save_cash", {
    isOn: true,
    fee: { $money: [200, "GBP"] },
    most: null,
    onlyWhole: true,
    deliveries: null,
  });
  const cookie = await consent("allow");
  await post("/music", cookie);
  const anonymous = events.at(-1)?.anonymous;
  expect(anonymous).toBeTruthy();
  const buyer = {
    guest: "guest",
    analytics: cookie.slice(cookie.indexOf("=") + 1),
    id: "external-first",
    emailVerified: true,
    email: "buyer@home.example",
  };
  async function ask<A>(name: string, input: Readonly<Record<string, Json>>) {
    const response = await askAsSite(name, { language: "en", ...input }, null, buyer);
    const result = await response.json<{ ok: A }>();
    expect(result).toHaveProperty("ok");
    return result.ok;
  }
  await ask("shop.cart.add", { variantId: "paper", quantity: 3, note: "A private note" });
  const { url } = await ask<{ url: string }>("shop.checkout", { cameFrom: "/books" });
  const checkout = new URL(url).pathname.split("/").at(-1) ?? "";
  const quote = await ask<{ deliveries: { cash: { seen: string } }[] }>("shop.open_checkout", {
    checkout,
    chosen: {},
    from: "GB",
  });
  const seen = quote.deliveries[0]?.cash.seen ?? "";
  const placed = await ask<{ url: string }>("shop.place_order", {
    checkout,
    seen,
    typed: {
      name: "Asha",
      email: buyer.email,
      country: "GB",
      line1: "1 Mill Street",
      city: "Leeds",
      postcode: "LS1 1AA",
      delivery: "post",
      payBy: "cash",
    },
  });
  const link = new URL(placed.url).pathname.split("/").at(-1) ?? "";
  const receipt = await askAsSite("shop.orders.get", { link }, null, buyer);
  const {
    ok: { id },
  } = await receipt.json<{ ok: { id: string } }>();
  const order = await owner.call("orders.get", { order: id });
  expect(order.paidAt).toBeNull();
  const line = order.lines[0]?.id ?? "";
  const send = (quantity: number) =>
    owner.call("orders.send", { id, items: [{ line, quantity }], tracking: null });
  return { owner, id, send, anonymous };
}

it("attributes the rounded cash total across both parcels only after the final delivery", async () => {
  const events = bind();
  const { owner, id, send, anonymous } = await cashOrder(events);
  await send(1);
  await send(2);
  await owner.call("orders.report", { id, parcel: 1, state: "delivered" });
  expect(events).toEqual([{ page: "/music", arrival: null, anonymous }]);
  await owner.call("orders.report", { id, parcel: 2, state: "delivered" });
  const paid = await owner.call("orders.get", { order: id });
  expect(paid.paidAt).toBeTruthy();
  expect(paid.funding?.paid).toEqual({ $money: [3600, "GBP"] });
  await vi.waitFor(() =>
    expect(events.at(-1)).toMatchObject({
      kind: "order.paid",
      order: id,
      amount: 3600,
      currency: "GBP",
      anonymous,
      account: expect.any(String),
    }),
  );
  expect(JSON.stringify(events)).not.toMatch(/private|Asha|home.example|external-first/u);
});

it("reports only the cash collected when cancelling a refused parcel settles the order", async () => {
  const delivered = Date.UTC(2040, 0, 3, 12);
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2040, 0, 2, 12) });
  const purchases: { event: Received; at: number | undefined }[] = [];
  const events = bind((event, at) => {
    if ("kind" in event && event.kind === "order.paid") purchases.push({ event, at });
  });
  const { owner, id, send } = await cashOrder(events);
  await send(2);
  await send(1);
  vi.setSystemTime(delivered);
  await owner.call("orders.report", { id, parcel: 1, state: "delivered" });
  await owner.call("orders.report", { id, parcel: 2, state: "refused" });
  await owner.call("orders.report", { id, parcel: 2, state: "back", unfit: [] });
  vi.setSystemTime(Date.UTC(2040, 0, 4, 12));
  await owner.call("orders.cancel_parcel", { id, parcel: 2, once: "refused" });
  const paid = await owner.call("orders.get", { order: id });
  expect(paid.paidAt).toBe(delivered);
  expect(paid.funding?.paid).toEqual({ $money: [2500, "GBP"] });
  await vi.waitFor(() =>
    expect(purchases).toMatchObject([
      { at: delivered, event: { order: id, amount: 2500, currency: "GBP" } },
    ]),
  );
});

it("retries a newly reported delivery even when the payment happened 31 days ago", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2040, 0, 2, 12) });
  const purchases: { event: Received; at: number | undefined }[] = [];
  const events = bind((event, at) => {
    if (!("kind" in event) || event.kind !== "order.paid") return;
    purchases.push({ event, at });
    if (purchases.length === 1) throw new Error("Reporting unavailable");
  });
  const { id, send } = await cashOrder(events);
  await send(3);
  await runDurableObjectAlarm(site());
  const delivered = Date.UTC(2040, 0, 3, 12);
  vi.setSystemTime(Date.UTC(2040, 1, 3, 12));
  const report = await askAsSite(
    "orders.report",
    {
      id,
      parcel: 1,
      state: "delivered",
      at: delivered,
    },
    null,
  );
  expect(await report.json()).toHaveProperty("ok");
  await vi.waitFor(() =>
    expect(purchases[0]).toMatchObject({
      at: delivered,
      event: { order: id, amount: 3600, currency: "GBP" },
    }),
  );
  await restart(site());
  vi.setSystemTime(Date.UTC(2040, 1, 4, 12));
  await runDurableObjectAlarm(site());
  await vi.waitFor(() => expect(purchases[1]).toEqual(purchases[0]));
});

it("keeps a submitted enquiry through a lost acknowledgement and retries with its original time and ID", async () => {
  const sent: { event: Received; at: number | undefined }[] = [];
  const monday = Date.UTC(2040, 0, 2, 12);
  vi.useFakeTimers({ toFake: ["Date"], now: monday });
  bind((event, at) => {
    sent.push({ event, at });
    if (sent.length === 1) throw new Error("Acknowledgement lost");
  });
  await openSite(school);
  await runDurableObjectAlarm(site());
  const saved = await onSite("/pakshi/forms/enquiries", {
    method: "POST",
    headers: { Accept: "application/json" },
    body: new URLSearchParams({ message: "Group lessons", "pakshi.waited": "60000" }),
  });
  expect(await saved.json()).toMatchObject({ sent: true });
  await vi.waitFor(() =>
    expect(sent[0]).toMatchObject({ at: monday, event: { kind: "form.submitted" } }),
  );
  await restart(site());
  vi.setSystemTime(Date.UTC(2040, 0, 3, 12));
  await runDurableObjectAlarm(site());
  await vi.waitFor(() => expect(sent[1]).toEqual(sent[0]));
});

it("forgets expired visitor histories and old events even while reporting is offline", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2040, 0, 2, 12) });
  const offline = async () => {
    throw new Error("Reporting offline");
  };
  bind();
  Object.assign(env, { VISITS: { collect: offline, explore: offline, look: offline } });
  await openSite(school);
  await runDurableObjectAlarm(site());
  const saved = await onSite("/pakshi/forms/enquiries", {
    method: "POST",
    headers: { Accept: "application/json", Cookie: await consent("allow") },
    body: new URLSearchParams({ message: "Group lessons", "pakshi.waited": "60000" }),
  });
  expect(await saved.json()).toMatchObject({ sent: true });
  const kept = () =>
    run(
      Database.use(
        ({ sql }) => sql`SELECT (SELECT count(*) FROM visits_browsers) AS histories,
          (SELECT count(*) FROM visits_pending) AS events`,
      ),
    );
  expect(await kept()).toEqual([{ histories: 1, events: 1 }]);
  vi.setSystemTime(Date.UTC(2040, 3, 2, 12));
  await runDurableObjectAlarm(site());
  await vi.waitFor(async () => expect(await kept()).toEqual([{ histories: 0, events: 0 }]));
});

it("refuses consent without a site policy and keeps each reporting scope separate", async () => {
  const events = bind();
  await openSite(school);
  const cookie = await consent("allow");
  await post("/first", cookie, "external-first");
  expect(events.at(-1)?.account).toBeTruthy();
  await restart(site());
  Object.assign(env, { VISITS_SITE: "other-school" });
  await post("/other", cookie, "external-first");
  expect(events.at(-1)).toEqual({ page: "/other", arrival: null });
  await openSite({ ...school, analytics: {} });
  const response = await post("allow", cookie, "", "/pakshi/visit/consent");
  expect(response.status).toBe(403);
  expect(response.headers.has("Set-Cookie")).toBe(false);
});

it("marks a missed click on its site day without affecting a replacement reporting scope", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2040, 6, 1, 23, 30) });
  const later = Date.UTC(2040, 6, 3, 12);
  bind(
    (event) => {
      if ("kind" in event && event.kind === "button.click") throw new Error("Stream offline");
    },
    async () => ({
      status: "ready",
      timeZone: "Europe/London",
      mixedTimeZones: false,
      linked: true,
      events: [],
      properties: [],
      refreshedAt: later,
      latestAt: null,
      series: [{ rows: [], omitted: 0 }],
    }),
  );
  await openSite(school);
  const owner = await openAsOwner();
  const click = { kind: "button.click", target: "enquire", page: "/groups" };
  expect((await post(JSON.stringify(click))).status).toBe(204);
  vi.setSystemTime(later);
  const report = () =>
    owner.call("visits.explore", {
      query: {
        first: "2040-07-02",
        last: "2040-07-02",
        cards: [{ kind: "counts", match: { event: "button.click" }, by: "name" }],
      },
    });
  expect((await report()).status).toBe("partial");
  await restart(site());
  Object.assign(env, { VISITS_SITE: "other-school" });
  expect((await report()).status).toBe("ready");
});
