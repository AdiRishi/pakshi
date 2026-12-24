import { expect, it } from "@effect/vitest";
import { env } from "cloudflare:workers";
import { Effect } from "effect";
import { TestClock } from "effect/testing";

import { access, buyer, ready, recording, storefront } from "../storefront.ts";

const origin = "https://staff.walks.example";

const opened = Effect.fnUntraced(function* (changes: Parameters<typeof storefront>[0] = {}) {
  const { checkout } = yield* storefront({ simulated: true, merchants: [], ...changes });
  const { checkoutId, action } = yield* ready(checkout.start(recording));
  if (action.kind !== "hosted") throw new Error("Expected a hosted page.");
  return { checkout, checkoutId, url: action.url };
});

const decide = (url: string, decision: string, headers: HeadersInit = { Origin: origin }) =>
  new Request(url, { method: "POST", headers, body: new URLSearchParams({ decision }) });

it.effect("a simulated site sells without an account, and returns the buyer to the site", () =>
  Effect.gen(function* () {
    const { checkout, checkoutId, url } = yield* opened();
    expect(url).toMatch(
      /^https:\/\/staff\.walks\.example\/webhooks\/payments\/test\?session=[a-f0-9]{64}$/u,
    );
    expect(url).not.toContain(checkoutId);
    const reply = yield* checkout.visit(decide(url, "pay"));
    expect(reply.status).toBe(303);
    expect(reply.headers.get("location")).toBe("https://walks.example/");
    expect(reply.headers.get("referrer-policy")).toBe("no-referrer");
    expect(yield* checkout.status({ buyer, checkoutId })).toMatchObject({ status: "paid" });
    yield* checkout.work();
    expect(yield* access.read.has("kim", "harbour-loop")).toBe(true);

    expect(yield* checkout.refund({ checkoutId, idempotencyKey: "half", amount: 400 })).toEqual({
      status: "succeeded",
      refunded: 400,
    });
    yield* checkout.work();
    expect(yield* checkout.refund({ checkoutId, idempotencyKey: "rest", amount: 400 })).toEqual({
      status: "succeeded",
      refunded: 800,
    });
    yield* checkout.work();
    expect(yield* access.read.has("kim", "harbour-loop")).toBe(false);
  }),
);

it.effect.each(["pay", "cancel"])("the first decision to %s stands", (decision) =>
  Effect.gen(function* () {
    const { checkout, checkoutId, url } = yield* opened();
    yield* checkout.visit(decide(url, decision));
    yield* checkout.visit(decide(url, decision === "pay" ? "cancel" : "pay"));
    expect(yield* checkout.status({ buyer, checkoutId })).toMatchObject({
      status: decision === "pay" ? "paid" : "expired",
    });
    const page = yield* Effect.flatMap(checkout.visit(new Request(url)), (reply) =>
      Effect.promise(() => reply.text()),
    );
    expect(page).not.toContain("<form");
    expect(page).toContain(decision === "pay" ? "Payment complete" : "Payment cancelled");
  }),
);

it.effect("the page takes only its own form, for a session that exists", () =>
  Effect.gen(function* () {
    const { checkout, checkoutId, url } = yield* opened();
    const form = { Origin: origin, "Content-Type": "application/x-www-form-urlencoded" };
    for (const request of [
      new Request(url.slice(0, -1)),
      new Request(url.split("?")[0] ?? ""),
      new Request(url, { method: "PUT" }),
      decide(url, "pay", {}),
      decide(url, "pay", { Origin: "https://walks.example" }),
      decide(url, "decline"),
      new Request(url, { method: "POST", headers: { Origin: origin }, body: "decision=pay" }),
      new Request(url, { method: "POST", headers: form, body: "decision=pay&amount=1" }),
    ])
      expect((yield* checkout.visit(request)).status).toBeGreaterThanOrEqual(400);
    expect(yield* checkout.status({ buyer, checkoutId })).toMatchObject({ status: "ready" });
  }),
);

it.effect("the page shows the exact price, and nothing that a buyer should not see", () =>
  Effect.gen(function* () {
    const show = Effect.fnUntraced(function* (currency: string, amount: number, title = "Map") {
      const { checkout, checkoutId, url } = yield* opened({
        offers: {
          audio: {
            title,
            amount,
            currency,
            taxClass: "standard",
            fulfilment: { kind: "access", resource: "harbour-loop" },
          },
        },
      });
      const reply = yield* checkout.visit(new Request(url));
      expect(reply.headers.get("cache-control")).toContain("no-store");
      expect(reply.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
      const page = yield* Effect.promise(() => reply.text());
      expect(page).not.toContain(checkoutId);
      yield* Effect.promise(() => env.DB.exec("DELETE FROM payments_checkouts"));
      return page;
    });
    const page = yield* show("GBP", 825, "Map </bdi><script>alert(1)</script>");
    expect(page).toContain("£8.25");
    expect(page).toContain("Map &lt;/bdi&gt;&lt;script&gt;");
    expect(page).not.toMatch(/<script>|<script[^>]*src=|<input|<iframe/iu);
    expect(yield* show("JPY", 825)).toContain("¥825 ");
    expect(yield* show("KWD", 825)).toContain("0.825");
    expect(yield* show("GBP", Number.MAX_SAFE_INTEGER)).toContain("90,071,992,547,409.91");
  }),
);

it.effect("a payment page stops taking payment once the checkout has closed", () =>
  Effect.gen(function* () {
    const { checkout, checkoutId, url } = yield* opened();
    yield* TestClock.adjust("36 minutes");
    yield* checkout.drain();
    yield* checkout.visit(decide(url, "pay"));
    expect(yield* checkout.status({ buyer, checkoutId })).toEqual({
      checkoutId,
      status: "expired",
    });
  }),
);

it.effect("a live site has no test payment page", () =>
  Effect.gen(function* () {
    const { url } = yield* opened();
    const { checkout } = yield* storefront();
    expect((yield* checkout.visit(decide(url, "pay"))).status).toBe(404);
  }),
);

it.effect(
  "the buyer returns to the site if their payment can't be saved, and it counts later",
  () =>
    Effect.gen(function* () {
      const { checkout, checkoutId, url } = yield* opened();
      yield* Effect.promise(() => env.DB.exec("ALTER TABLE jobs_saved RENAME TO jobs_away"));
      const reply = yield* checkout.visit(decide(url, "pay"));
      expect(reply.status).toBe(303);
      yield* Effect.promise(() => env.DB.exec("ALTER TABLE jobs_away RENAME TO jobs_saved"));
      yield* TestClock.adjust("1 minute");
      yield* checkout.drain();
      expect(yield* checkout.status({ buyer, checkoutId })).toMatchObject({ status: "paid" });
    }),
);
