import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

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
    expect(yield* access.has("kim", "harbour-loop")).toBe(true);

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
    expect(yield* access.has("kim", "harbour-loop")).toBe(false);
  }),
);

it.effect("a live site has no test payment page", () =>
  Effect.gen(function* () {
    const { url } = yield* opened();
    const { checkout } = yield* storefront();
    expect((yield* checkout.visit(decide(url, "pay"))).status).toBe(404);
  }),
);
