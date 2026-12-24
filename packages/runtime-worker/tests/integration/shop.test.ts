import access from "@pakshi/access-runtime";
import commerce from "@pakshi/commerce-runtime";
import customers from "@pakshi/customers-runtime";
import orders from "@pakshi/orders-runtime";
import payments from "@pakshi/payments-runtime";
import type { JsonObject, SiteCall } from "@repo/protocol";
import { waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { assert, expect, it, onTestFinished, vi } from "vitest";

import { install, type default as Runtime } from "../../src/index.ts";
import { accounts, startWithVisitors } from "../visitors.ts";

install(payments);
install(customers);
install(access);
install(orders);
install(commerce);

const shopConfig = {
  modules: [
    ...accounts,
    { id: "customers", runtime: "@pakshi/customers-runtime", options: {} },
    { id: "access", runtime: "@pakshi/access-runtime", options: {} },
    { id: "commerce", runtime: "@pakshi/commerce-runtime", options: {} },
    { id: "orders", runtime: "@pakshi/orders-runtime", options: { path: "/order" } },
    {
      id: "payments",
      runtime: "@pakshi/payments-runtime",
      options: {
        providers: [],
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
        },
      },
    },
  ],
} as const;

const shop = (host?: Partial<Parameters<typeof startWithVisitors>[0]>) =>
  startWithVisitors({
    DB: env.DB,
    FILES: env.FILES,
    LIMITER: env.LIMITER,
    IMAGES: env.IMAGES,
    RUN_ID: "walks",
    MODULE_SECRET: crypto.randomUUID(),
    STAFF_TOKEN: "private",
    MODE: "simulated",
    SITE_ORIGIN: "https://walks.example",
    PUBLIC_URL: "https://staff.example/projects/walks/staff/",
    CONFIG: shopConfig,
    ...host,
  });

type Started = Awaited<ReturnType<typeof shop>>;

/** Lets the replies finish, then runs the queue until nothing is left to do. */
async function settle({ runtime, context, jobs }: Pick<Started, "runtime" | "context" | "jobs">) {
  do await waitOnExecutionContext(context);
  while (await jobs.deliver(runtime));
}

/** The host takes its own prefix off the address before it reaches the Runtime. */
const local = (url: string) => url.replace("/projects/walks/staff/", "/");

async function pay(runtime: Runtime, url: string) {
  const response = await runtime.fetch(
    new Request(local(url), {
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

it("delivers the purchase to the original listener after sign-out, where staff can find it", async () => {
  const { runtime, site, login, auth, context, jobs } = await shop();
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
  await settle({ runtime, context, jobs });
  expect(await site.shop("resources", ["harbour"], second)).toEqual([]);
  const phone = { cookie: await login("camille@example.com") };
  expect(await site.shop("resources", ["harbour", "marsh"], phone)).toEqual(["harbour"]);
  expect(await site.shop("recover", { idempotencyKey: "first" }, phone)).toMatchObject({
    checkoutId: purchase.checkoutId,
    status: "paid",
    fulfilment: "fulfilled",
  });
  const people = async (contains: string) => {
    const response = await runtime.fetch(
      new Request("https://staff/api/access/people.list", {
        method: "POST",
        headers: {
          Authorization: "Bearer private",
          "X-Pakshi-Staff": "coordinator",
          "X-Pakshi-Permissions": '["access.read"]',
        },
        body: JSON.stringify({ where: { person: { contains } } }),
      }),
    );
    return (await response.json<{ items: unknown[] }>()).items;
  };
  expect(await people("Camille@")).toMatchObject([
    { person: "camille@example.com", what: ["harbour"], why: "bought", state: "open" },
  ]);
  expect(await people("sam@")).toEqual([]);
});

it("keeps a purchase made during a release for the handler that release adds", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => void vi.useRealTimers());
  const delivered: SiteCall[] = [];
  const { runtime, site, login, context, jobs } = await shop({
    STAFF_PROJECT: "walks",
    STAFF_ORIGIN: "https://staff.example",
    STAFF_SECRET: crypto.randomUUID(),
    PUBLIC_URL: "https://staff.example/",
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
  const cookie = await login("camille@example.com");
  const listener = await site.authUser(cookie);
  assert(listener);
  const prepared = await post("prepare", {
    ...shopConfig,
    site: { handlers: ["event:checkout.paid"], schedules: [] },
  });
  assert(prepared.ok);
  const release = { deployment: 1, version: "first", revision: await prepared.text() };
  assert((await post("begin", release)).ok);

  const input = { offer: "audio", idempotencyKey: "first", recipient: listener.id };
  const purchase = await site.shop("start", input, { cookie });
  assert(purchase.status === "ready" && purchase.action.kind === "hosted");
  // A provider sends its notice again after this answer.
  expect((await runtime.fetch(new Request(purchase.action.url))).status).toBe(503);
  await runtime.scheduled();
  expect(delivered).toEqual([]);

  assert((await post("confirm", release)).ok);
  await pay(runtime, purchase.action.url);
  vi.setSystemTime(Date.now() + 60_000);
  await runtime.scheduled();
  await settle({ runtime, context, jobs });
  expect(await site.shop("resources", null, { cookie })).toEqual(["harbour"]);
  expect(delivered).toMatchObject([
    {
      handler: "event:checkout.paid",
      input: {
        payload: {
          checkout: {
            id: purchase.checkoutId,
            items: [{ offer: "audio", quantity: 1 }],
            recipientId: listener.id,
          },
        },
      },
    },
  ]);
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
  for (const visitor of [{ guest }, { cookie }])
    expect(await site.shop("claimCart", claim, visitor)).toEqual({ status: "forbidden" });
  const other = { guest: await site.guest(), cookie };
  expect(await site.shop("claimCart", claim, other)).toEqual({ status: "conflict" });
  expect(await site.shop("cart", query, { cookie })).toBeNull();
  expect(await site.shop("claimCart", claim, { guest, cookie })).toMatchObject({ status: "saved" });
  expect(await site.shop("cart", query, { cookie })).toMatchObject({ lines: cart.lines });
  expect(await site.shop("cart", query, { guest })).toMatchObject({ lines: [] });
});

it("issues a guest order once and keeps the receipt private across checkout retries", async () => {
  const { runtime, site, context, jobs } = await shop();
  const guest = await site.guest();
  const contact = { name: "Asha Rao", email: "asha@walks.example" };
  const input = { offer: "map", idempotencyKey: "one", contact };
  const result = await site.shop("start", input, { guest });
  assert(result.status === "ready" && result.action.kind === "hosted");
  const url = result.action.url;
  await pay(runtime, url);
  await pay(runtime, url);
  await settle({ runtime, context, jobs });
  const retry = await site.shop("start", input, { guest });
  expect(retry).toMatchObject({ status: "paid", checkoutId: result.checkoutId });
  const query = { checkoutId: result.checkoutId };
  const order = await site.shop("byCheckout", query, { guest });
  assert(order);
  expect(order.amount).toBe(325);
  const other = { guest: await site.guest() };
  expect(await site.shop("byCheckout", query, other)).toBeNull();
  expect(await site.shop("get", { orderId: order.orderId }, other)).toBeNull();

  const link = await runtime.fetch(
    new Request("https://staff/api/orders/issueLink", {
      method: "POST",
      headers: {
        Authorization: "Bearer private",
        "X-Pakshi-Staff": "coordinator",
        "X-Pakshi-Permissions": '["orders.manage"]',
      },
      body: JSON.stringify({ orderId: order.orderId }),
    }),
  );
  const page = new URL((await link.json<{ url: string }>()).url);
  const token = new URLSearchParams(page.hash.slice(1)).get("token");
  assert(token);
  expect(await site.shop("get", { orderId: order.orderId, token }, other)).toEqual(order);
});
