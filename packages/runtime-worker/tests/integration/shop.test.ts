import { checkout, libraryPass } from "@pakshi/payments";
import type { RefundInput } from "@pakshi/payments-runtime";
import type { JsonObject, SiteCall } from "@repo/protocol";
import { waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { assert, expect, it, onTestFinished, vi } from "vitest";

import type Runtime from "../../src/index.ts";
import { startWithVisitors } from "../visitors.ts";

const shopConfig = {
  auth: { id: "auth" },
  access: { id: "access" },
  subscriptions: { id: "subscriptions" },
  orders: { id: "orders", path: "/order" },
  commerce: { id: "commerce" },
  payments: {
    id: "payments",
    presentation: "hosted",
    returnPath: "/checkout",
    tax: { mode: "inclusive", rates: { standard: 2000 } },
    offers: {
      audio: {
        title: "Harbour Loop",
        amount: 800,
        currency: "GBP",
        taxClass: "standard",
        fulfilment: { kind: "access", resource: "harbour" },
      },
      map: {
        title: "Folded map",
        amount: 325,
        currency: "GBP",
        taxClass: "standard",
        fulfilment: { kind: "order", collection: "Ferry steps" },
      },
      monthly: {
        title: "All walks",
        amount: 1500,
        currency: "GBP",
        taxClass: "standard",
        fulfilment: {
          kind: "pass",
          plan: "library",
          resources: ["harbour", "marsh"],
          periodMonths: 1,
        },
      },
    },
  },
} as const;

const shop = (host?: Partial<Parameters<typeof startWithVisitors>[0]>) =>
  startWithVisitors({
    DB: env.DB,
    FILES: env.FILES,
    LIMITER: env.LIMITER,
    IMAGES: env.IMAGES,
    RUN_ID: "walks",
    SITE_AUTH_SECRET: crypto.randomUUID(),
    STAFF_TOKEN: "private",
    MODE: "simulated",
    SITE_ORIGIN: "https://walks.example",
    PAYMENT_URL: "https://staff.example/projects/walks/staff/",
    CONFIG: shopConfig,
    ...host,
  });

async function pay(runtime: Runtime, url: string) {
  const response = await runtime.fetch(
    new Request(url, {
      method: "POST",
      headers: {
        Origin: "https://staff.example",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: "decision=pay",
    }),
  );
  assert.equal(response.status, 303);
  expect(response.headers.get("location")).toBe("https://walks.example/checkout");
}

function manage(
  runtime: Runtime,
  path: string,
  input: { orderId: string } | { checkoutId: string } | RefundInput,
) {
  return runtime.fetch(
    new Request("https://staff/" + path, {
      method: "POST",
      headers: {
        Authorization: "Bearer private",
        "X-Pakshi-Staff": "coordinator",
        "X-Pakshi-Permissions": JSON.stringify(["orders.manage", "payments.refund"]),
      },
      body: JSON.stringify(input),
    }),
  );
}

it("delivers the purchase to the original listener after sign-out without a return visit", async () => {
  const { runtime, site, login, auth, context } = await shop();
  const cookie = await login("camille@example.com");
  const listener = await site.authUser(cookie);
  assert(listener);
  const input = { offer: "audio", idempotencyKey: "first", recipient: listener.id };
  const purchase = await site.shop("start", input, { cookie });
  assert(purchase.status === "ready" && purchase.action.kind === "hosted");
  expect(await site.shop("resources", null, { cookie })).toEqual([]);
  await auth("sign-out", {}, cookie);
  const second = { cookie: await login("sam@example.com") };
  expect(await site.shop("start", input, second)).toEqual({ status: "forbidden" });
  expect(await site.shop("status", purchase.checkoutId, second)).toBeNull();
  await pay(runtime, purchase.action.url);
  await waitOnExecutionContext(context);
  expect(await site.shop("resources", ["harbour"], second)).toEqual([]);
  const phone = { cookie: await login("camille@example.com") };
  expect(await site.shop("resources", ["harbour", "marsh"], phone)).toEqual(["harbour"]);
  expect(await site.shop("recover", { idempotencyKey: "first" }, phone)).toMatchObject({
    checkoutId: purchase.checkoutId,
    status: "paid",
    fulfilment: "fulfilled",
  });
});

it("keeps a purchase made during a release for the handler that release adds", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => void vi.useRealTimers());
  const delivered: SiteCall[] = [];
  const { runtime, site, login, context, jobs } = await shop({
    STAFF_PROJECT: "walks",
    STAFF_ORIGIN: "https://staff.example",
    STAFF_SECRET: crypto.randomUUID(),
    PAYMENT_URL: "https://staff.example/",
    SITE: {
      async pakshi(call) {
        delivered.push(call);
        return null;
      },
    },
  });
  const post = (path: string, body: JsonObject) =>
    runtime.fetch(
      new Request("https://staff.example/schema/" + path, {
        method: "POST",
        headers: { Authorization: "Bearer private" },
        body: JSON.stringify(body),
      }),
    );
  const prepared = await post("prepare", {
    ...shopConfig,
    site: { handlers: ["event:checkout.paid"], schedules: [] },
  });
  assert(prepared.ok);
  const release = { deployment: 1, version: "first", revision: await prepared.text() };
  assert((await post("begin", release)).ok);

  const cookie = await login("camille@example.com");
  const listener = await site.authUser(cookie);
  assert(listener);
  const input = { offer: "audio", idempotencyKey: "first", recipient: listener.id };
  const purchase = await site.shop("start", input, { cookie });
  assert(purchase.status === "ready" && purchase.action.kind === "hosted");
  await pay(runtime, purchase.action.url);
  await waitOnExecutionContext(context);
  await runtime.scheduled();
  expect(await site.shop("resources", null, { cookie })).toEqual(["harbour"]);
  expect(delivered).toEqual([]);

  assert((await post("confirm", release)).ok);
  vi.setSystemTime(Date.now() + 60_000);
  await runtime.scheduled();
  await waitOnExecutionContext(context);
  await jobs.deliver(runtime);
  expect(delivered).toMatchObject([
    {
      handler: "event:checkout.paid",
      input: {
        payload: {
          id: purchase.checkoutId,
          items: [{ offer: "audio", quantity: 1 }],
          recipientId: listener.id,
        },
      },
    },
  ]);
});

const handlers = ["event:checkout.paid"];

/** A standalone shop on release A, with the calls the publisher makes to switch releases. */
async function standaloneShop() {
  const delivered: SiteCall[] = [];
  const started = await shop({
    STAFF_PROJECT: "walks",
    STAFF_ORIGIN: "https://staff.example",
    STAFF_SECRET: crypto.randomUUID(),
    PAYMENT_URL: "https://staff.example/",
    SITE: {
      async pakshi(call) {
        delivered.push(call);
        return null;
      },
    },
  });
  const { runtime, context, jobs } = started;
  let deployment = 0;
  async function publish(site: { handlers: string[]; schedules: [] }) {
    const post = async (path: string, body: JsonObject) => {
      const request = new Request("https://staff.example/schema/" + path, {
        method: "POST",
        headers: { Authorization: "Bearer private" },
        body: JSON.stringify(body),
      });
      const response = await runtime.fetch(request);
      assert(response.ok);
      return response.text();
    };
    const revision = await post("prepare", { ...shopConfig, site });
    const release = { deployment: ++deployment, version: "v" + deployment, revision };
    await post("begin", release);
    await post("confirm", release);
    return revision;
  }
  async function cron() {
    vi.setSystemTime(Date.now() + 60_000);
    await runtime.scheduled();
    await waitOnExecutionContext(context);
    await jobs.deliver(runtime);
  }
  /** Buys the recording, then puts its delivery off so that a later visit has to finish it. */
  async function paid() {
    const cookie = await started.login("camille@example.com");
    const listener = await started.site.authUser(cookie);
    assert(listener);
    const input = { offer: "audio", idempotencyKey: "first", recipient: listener.id };
    const purchase = await started.site.shop("start", input, { cookie });
    assert(purchase.status === "ready" && purchase.action.kind === "hosted");
    const { checkoutId, action } = purchase;
    await env.DB.exec(
      "CREATE TRIGGER offline BEFORE UPDATE OF fulfilled_at ON payments_checkouts BEGIN SELECT RAISE(ABORT, 'offline'); END",
    );
    await pay(runtime, action.url);
    await waitOnExecutionContext(context).catch(() => {});
    await env.DB.exec("DROP TRIGGER offline");
    await env.DB.exec("DELETE FROM payments_paid_events");
    await env.DB.exec("UPDATE payments_checkouts SET lease = NULL, due_at = 0");
    return { checkoutId, cookie };
  }
  return { ...started, delivered, publish, cron, paid };
}

it("announces a purchase through the live release, even from a visit to the old one", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => void vi.useRealTimers());
  const { publish, paid, cron, delivered, connectTo } = await standaloneShop();
  const old = await publish({ handlers: [], schedules: [] });
  const { checkoutId, cookie } = await paid();
  await publish({ handlers, schedules: [] });

  const { site, finished } = connectTo(old);
  expect(await site.shop("status", checkoutId, { cookie })).toMatchObject({ status: "paid" });
  await finished();
  await cron();
  await cron();
  expect(delivered).toMatchObject([
    { handler: "event:checkout.paid", input: { payload: { id: checkoutId } } },
  ]);
});

it("sends a purchase to the site's handler without waiting for cron", async () => {
  const { publish, paid, jobs, connectTo } = await standaloneShop();
  const live = await publish({ handlers, schedules: [] });
  const { checkoutId, cookie } = await paid();
  const { site, finished } = connectTo(live);
  await site.shop("status", checkoutId, { cookie });
  await finished();
  expect(jobs.waiting()).toBe(1);
});

it("runs a purchase's handler under one ID when saving its job is interrupted", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => void vi.useRealTimers());
  const { publish, paid, cron, delivered } = await standaloneShop();
  await publish({ handlers, schedules: [] });
  const { checkoutId } = await paid();
  await env.DB.exec(
    "CREATE TRIGGER stopped BEFORE DELETE ON payments_paid_events BEGIN SELECT RAISE(ABORT, 'stopped'); END",
  );
  await cron().catch(() => {});
  await env.DB.exec("DROP TRIGGER stopped");
  await cron();
  await cron();
  expect(delivered).toMatchObject([
    { input: { id: JSON.stringify(["site", "event:checkout.paid", checkoutId]) } },
  ]);
});

it("leaves a purchase on a managed host for the drain, which knows the live release", async () => {
  const { site, runtime, login, context, jobs } = await shop({
    CONFIG: { ...shopConfig, site: { handlers, schedules: [] } },
  });
  const cookie = await login("camille@example.com");
  const listener = await site.authUser(cookie);
  assert(listener);
  const input = { offer: "audio", idempotencyKey: "first", recipient: listener.id };
  const purchase = await site.shop("start", input, { cookie });
  assert(purchase.status === "ready" && purchase.action.kind === "hosted");
  await pay(runtime, purchase.action.url);
  await waitOnExecutionContext(context);
  await env.DB.exec("UPDATE payments_checkouts SET fulfilled_at = NULL, lease = NULL, due_at = 0");
  await site.shop("status", purchase.checkoutId, { cookie });
  await waitOnExecutionContext(context);
  expect(jobs.waiting()).toBe(0);
  await runtime.drain();
  await waitOnExecutionContext(context);
  expect(jobs.waiting()).toBe(1);
});

it("withdraws a refunded recording without waiting for the next scheduled run", async () => {
  const { runtime, site, login, context } = await shop();
  const cookie = await login("listener@example.com");
  const user = await site.authUser(cookie);
  assert(user);
  const input = { offer: "audio", idempotencyKey: "harbour", recipient: user.id };
  const purchase = await site.shop("start", input, { cookie });
  assert(purchase.status === "ready" && purchase.action.kind === "hosted");
  await pay(runtime, purchase.action.url);
  await waitOnExecutionContext(context);
  expect(await site.shop("resources", null, { cookie })).toEqual(["harbour"]);
  const { checkoutId } = purchase;
  const detail = await manage(runtime, "payments/get", { checkoutId });
  assert.equal(detail.status, 200);
  const { balance } = await detail.json<{ balance: { nextKey: string } }>();
  const result = await manage(runtime, "payments/refund", {
    checkoutId,
    idempotencyKey: balance.nextKey,
    amount: 800,
  });
  assert.equal(result.status, 200);
  expect(await result.json()).toMatchObject({ status: "succeeded" });
  await waitOnExecutionContext(context);
  expect(await site.shop("resources", null, { cookie })).toEqual([]);
});

it("lets only the buyer cancel a checkout, and tells staff what the provider says", async () => {
  const { runtime, site } = await shop();
  const guest = await site.guest();
  const purchase = await site.shop("start", { offer: "map", idempotencyKey: "one" }, { guest });
  assert(purchase.status === "ready");
  const { checkoutId } = purchase;
  const claim = { idempotencyKey: "one" };
  expect(await site.shop("cancel", claim, { guest: await site.guest() })).toBeNull();
  expect(await site.shop("status", checkoutId, { guest })).toMatchObject({ status: "ready" });
  expect(await site.shop("cancel", claim, { guest })).toEqual({ checkoutId, status: "expired" });
  const reconciled = await manage(runtime, "payments/reconcile", { checkoutId });
  expect(await reconciled.json()).toEqual({ checkoutId, status: "expired" });
  const detail = await manage(runtime, "payments/get", { checkoutId });
  expect(await detail.json()).toMatchObject({ status: "expired", giftReturned: 0 });
});

it("requires both the guest and the signed-in buyer to move a basket", async () => {
  const { site, login } = await shop();
  const guest = await site.guest();
  const cart = {
    cartId: "departure",
    market: "GB",
    currency: "GBP",
    lines: [{ variantId: "map", quantity: 1 }],
    idempotencyKey: "save",
    revision: null,
  };
  const saved = await site.shop("saveCart", cart, { guest });
  assert(saved.status === "saved");
  const query = { cartId: cart.cartId };
  const claim = { ...query, revision: saved.revision };
  const cookie = await login("guest@example.com");
  for (const visitor of [{ guest }, { cookie }, { guest: crypto.randomUUID(), cookie }])
    expect(await site.shop("claimCart", claim, visitor)).toEqual({ status: "forbidden" });
  expect(await site.shop("cart", query, { cookie })).toBeNull();
  expect(await site.shop("claimCart", claim, { guest, cookie })).toMatchObject({ status: "saved" });
  expect(await site.shop("cart", query, { cookie })).toMatchObject({ lines: cart.lines });
  expect(await site.shop("cart", query, { guest })).toMatchObject({ lines: [] });
});

it("a report needs the current session and cannot provide or change access", async () => {
  const { site, login, auth } = await shop();
  const cookie = await login("listener@example.com");
  const problem = { resource: "harbour", checkoutId: crypto.randomUUID() };
  const reported = await site.shop("reportProblem", problem, { cookie });
  assert(reported.status === "reported");
  expect(reported).toEqual({
    status: "reported",
    reference: expect.stringMatching(/^pk_[a-f0-9]{16}$/u),
    expiresAt: expect.any(Number),
  });
  expect(reported.expiresAt).toBeGreaterThan(Date.now());
  expect(await site.shop("resources", null, { cookie })).toEqual([]);
  expect(await site.shop("status", problem.checkoutId, { cookie })).toBeNull();

  const forged = { ...problem, granted: true, userId: "other" };
  expect(await site.shop("reportProblem", forged, { cookie })).toEqual({ status: "invalid" });
  expect(
    await site.shop("reportProblem", { ...problem, checkoutId: reported.reference }, { cookie }),
  ).toEqual({ status: "invalid" });
  await auth("sign-out", {}, cookie);
  for (const visitor of [
    { cookie },
    { cookie: reported.reference },
    { guest: reported.reference },
  ]) {
    expect(await site.shop("reportProblem", problem, visitor)).toEqual({ status: "forbidden" });
    expect(await site.shop("resources", null, visitor)).toEqual([]);
  }
});

it("issues a guest order once and keeps the receipt private across checkout retries", async () => {
  const { runtime, site, context } = await shop();
  const guest = await site.guest();
  const input = { offer: "map", idempotencyKey: "one" };
  const result = await site.shop("start", input, { guest });
  assert(result.status === "ready" && result.action.kind === "hosted");
  const url = result.action.url;
  expect((await runtime.fetch(new Request(url))).status).toBe(200);
  await pay(runtime, url);
  await pay(runtime, url);
  await waitOnExecutionContext(context);
  const retry = await site.shop("start", input, { guest });
  expect(retry).toMatchObject({ status: "paid", checkoutId: result.checkoutId });
  const query = { checkoutId: result.checkoutId };
  const order = await site.shop("byCheckout", query, { guest });
  assert(order);
  expect(order.terms.delivery).toEqual({ kind: "collection", label: "Ferry steps" });
  expect(order.amount).toBe(325);
  const other = { guest: await site.guest() };
  expect(await site.shop("byCheckout", query, other)).toBeNull();
  expect(await site.shop("order", { orderId: order.orderId }, other)).toBeNull();

  const link = await manage(runtime, "orders/issue-link", { orderId: order.orderId });
  assert.equal(link.status, 200);
  const page = new URL((await link.json<{ url: string }>()).url);
  expect(page.origin + page.pathname).toBe("https://walks.example/order");
  const token = new URLSearchParams(page.hash.slice(1)).get("token");
  assert(token);
  expect(await site.shop("order", { orderId: order.orderId, token }, other)).toEqual(order);
});

it("sells a recording and a pass on a site without Commerce or Orders", async () => {
  const { runtime, site, login, context } = await shop({
    CONFIG: {
      auth: { id: "auth" },
      access: { id: "access" },
      subscriptions: { id: "subscriptions" },
      payments: {
        id: "payments",
        presentation: "hosted",
        returnPath: "/checkout",
        tax: { mode: "exclusive", rates: { standard: 2000 } },
        offers: {
          audio: {
            title: "Harbour Loop",
            amount: 800,
            currency: "GBP",
            taxClass: "standard",
            fulfilment: { kind: "access", resource: "harbour" },
          },
          monthly: {
            title: "All walks",
            amount: 1500,
            currency: "GBP",
            taxClass: "standard",
            fulfilment: { kind: "pass", plan: "library", resources: ["marsh"], periodMonths: 1 },
          },
        },
      },
    },
  });
  const cookie = await login("walker@example.com");
  const user = await site.authUser(cookie);
  assert(user);
  const nobody = await site.shop("start", { offer: "audio", idempotencyKey: "a" }, { cookie });
  expect(nobody).toEqual({ status: "invalid" });

  async function buy(input: Parameters<typeof site.shop<"start">>[1], amount: number) {
    const purchase = await site.shop("start", input, { cookie });
    assert(purchase.status === "ready" && purchase.action.kind === "hosted");
    const { checkoutId } = purchase;
    const detail = await manage(runtime, "payments/get", { checkoutId });
    expect(await detail.json()).toMatchObject({ amount, hasGoods: false, hasAccess: true });
    await pay(runtime, purchase.action.url);
    await waitOnExecutionContext(context);
    expect(await site.shop("status", checkoutId, { cookie })).toMatchObject({
      status: "paid",
      fulfilment: "fulfilled",
    });
    return checkoutId;
  }
  await buy({ offer: "audio", idempotencyKey: "recording", recipient: user.id }, 960);
  expect(await site.shop("resources", null, { cookie })).toEqual(["harbour"]);
  const agreementId = await buy(
    { offer: "monthly", idempotencyKey: "pass", subscriber: user.id },
    1800,
  );
  expect((await site.shop("resources", null, { cookie })).toSorted()).toEqual(["harbour", "marsh"]);
  expect(await site.shop("subscriptions", null, { cookie })).toMatchObject([
    { agreementId, plan: "library", status: "active" },
  ]);
  const { results } = await env.DB.prepare(
    "SELECT name FROM sqlite_schema WHERE name LIKE 'commerce%' OR name LIKE 'orders%'",
  ).all();
  expect(results).toEqual([]);
});

it("sells a new pass when the visitor has no agreement to extend", async () => {
  const payments = checkout({
    tax: { mode: "inclusive", rates: { standard: 2000 } },
    offers: {
      monthly: {
        title: "All walks",
        amount: 1500,
        currency: "GBP",
        taxClass: "standard",
        fulfilment: libraryPass("library", 1, ["marsh"]),
      },
    },
  });
  const { site, login } = await shop({
    CONFIG: {
      auth: { id: "auth" },
      access: { id: "access" },
      subscriptions: { id: "subscriptions" },
      payments,
    },
  });
  const cookie = await login("walker@example.com");
  const subscriber = await site.authUser(cookie);
  assert(subscriber);
  const [pass] = await site.shop("subscriptions", null, { cookie });
  const agreementId = pass?.agreementId;
  const purchase = await payments
    .client(site.connection("payments", { cookie }))
    .start({ offer: "monthly", subscriber, agreementId, idempotencyKey: "first" });
  expect(purchase.status).toBe("ready");
});

it("only lets the subscriber close renewals and retains their paid period", async () => {
  const { runtime, site, login, context } = await shop();
  const cookie = await login("walker@example.com");
  const user = await site.authUser(cookie);
  assert(user);
  const input = { offer: "monthly", idempotencyKey: "spring", subscriber: user.id };
  const result = await site.shop("start", input, { cookie });
  assert(result.status === "ready" && result.action.kind === "hosted");
  await pay(runtime, result.action.url);
  await waitOnExecutionContext(context);
  const [pass] = await site.shop("subscriptions", null, { cookie });
  assert(pass);
  expect(pass.status).toBe("active");
  const other = { cookie: await login("other@example.com") };
  expect(await site.shop("stopRenewals", pass.agreementId, other)).toBe(false);
  expect(await site.shop("stopRenewals", pass.agreementId, { cookie })).toBe(true);
  expect(await site.shop("resources", ["marsh"], { cookie })).toEqual(["marsh"]);
  expect(await site.shop("subscriptions", null, { cookie })).toMatchObject([{ renews: false }]);
});
