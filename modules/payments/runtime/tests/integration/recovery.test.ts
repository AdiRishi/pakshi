import { expect, it } from "@effect/vitest";
import { env } from "cloudflare:workers";
import { Effect } from "effect";

import { makePayments } from "../../src/index.ts";
import { audio, Merchant, RefundingMerchant, open, setup } from "../merchant.ts";

it.effect(
  "replaying into a fresh D1 preserves the original grants, refunds and still-payable sessions",
  () =>
    Effect.gen(function* () {
      const original = new RefundingMerchant();
      const journals = new Map<string, number>();
      const revoked = new Set<string>();
      const { payments, config } = yield* setup({
        provider: original,
        fulfil: ({ checkoutId }) =>
          Effect.sync(() => {
            if (!journals.has(checkoutId)) journals.set(checkoutId, 0);
          }),
        onRefund: ({ checkoutId, amount, refunded }) =>
          Effect.sync(() => {
            if (amount === refunded) revoked.add(checkoutId);
          }),
      });
      const returned = { ...audio, idempotencyKey: "returned" };
      const waiting = { ...audio, idempotencyKey: "waiting" };
      const first = yield* open(payments);
      const second = yield* open(payments, returned);
      original.pay(first.checkoutId);
      original.pay(second.checkoutId);
      yield* payments.drain();
      journals.set(first.checkoutId, 7);

      const partial = { checkoutId: first.checkoutId, idempotencyKey: "credit", amount: 200 };
      const full = { checkoutId: second.checkoutId, idempotencyKey: "return", amount: 800 };
      expect(yield* payments.refund(partial)).toEqual({ status: "succeeded", refunded: 200 });
      expect(yield* payments.refund(full)).toEqual({ status: "succeeded", refunded: 800 });
      original.loseReply = true;
      const third = yield* payments.start(waiting);
      if (third.status !== "pending") throw new Error(third.status);

      const replacement = new Merchant("replacement");
      const isolated = { ...config, db: env.RESTORED, provider: replacement };
      const disconnected = makePayments(isolated);
      yield* disconnected.initialize();
      expect(yield* disconnected.recover(audio)).toEqual({
        status: "pending",
        checkoutId: first.checkoutId,
      });
      expect(
        yield* disconnected.status({ checkoutId: second.checkoutId, buyer: "guest:other" }),
      ).toBeNull();

      const restored = makePayments({ ...isolated, previousProviders: [original] });
      original.recoverable = false;
      expect(yield* restored.recover(audio)).toEqual({
        checkoutId: first.checkoutId,
        status: "paid",
        fulfilment: "pending",
        refunded: 200,
      });
      expect(yield* restored.recover(returned)).toEqual({
        checkoutId: second.checkoutId,
        status: "paid",
        fulfilment: "pending",
        refunded: 800,
      });
      expect(yield* restored.start(waiting)).toEqual(third);
      yield* restored.drain();
      expect([...revoked]).toEqual([second.checkoutId]);
      expect(journals.get(first.checkoutId)).toBe(7);

      original.pay(third.checkoutId);
      const notice = original.notice(third.checkoutId);
      expect(yield* restored.webhook(notice)).toBe(true);
      expect(yield* restored.webhook(notice)).toBe(true);
      yield* restored.drain();
      expect(yield* restored.recover(waiting)).toEqual({
        checkoutId: third.checkoutId,
        status: "paid",
        fulfilment: "fulfilled",
        refunded: 0,
      });
      expect(yield* restored.refund(partial)).toEqual({ status: "succeeded", refunded: 200 });
      expect(yield* restored.refund(full)).toEqual({ status: "succeeded", refunded: 800 });
      yield* restored.drain();
      expect([...journals.keys()].filter((id) => !revoked.has(id))).toEqual([
        first.checkoutId,
        third.checkoutId,
      ]);
      expect(original.sessions.size).toBe(3);
      expect(original.issued.size).toBe(2);
      expect(replacement.sessions.size).toBe(0);
    }),
);
