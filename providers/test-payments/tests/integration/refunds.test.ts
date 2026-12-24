import type { PaymentProvider, RefundRequest } from "@pakshi/payment-service";
import { expect, it } from "vitest";

import { makeTestPayments } from "../../src/index.ts";
import { audio, config, confirm, setup } from "../fixture.ts";

async function issue(refunds: NonNullable<PaymentProvider["refunds"]>, request: RefundRequest) {
  const refund = await refunds.start(request);
  if (refund.status === "rejected") throw new Error("Refund refused");
  return refund;
}

async function paid() {
  const { open, fetch, notify, provider } = await setup();
  const { url, session } = await open();
  await fetch(confirm(url, "pay"), notify);
  const payment = await provider.read(audio, session.id);
  if (payment.status !== "paid") throw new Error("Expected a paid session");
  const request = {
    payment,
    amount: 300,
    reference: "965aaa8c-38d3-410d-a916-44e0dadebc11",
    createdAt: audio.createdAt + 1000,
  } satisfies RefundRequest;
  return { request, refunds: provider.refunds };
}

it("recovers a lost refund response exactly once and retains the remaining balance", async () => {
  const { request, refunds } = await paid();
  const lost = makeTestPayments({ ...config, settings: { refund: "lose-reply" } });
  await expect(lost.provider.refunds.start(request)).rejects.toThrow(Error);
  const recovered = await issue(lost.provider.refunds, request);
  expect(recovered).toEqual({
    id: expect.any(String),
    paymentId: request.payment.paymentId,
    amount: 300,
    currency: "GBP",
    status: "succeeded",
  });
  expect(await refunds.read(request, recovered.id)).toEqual(recovered);
  expect(await refunds.start(request)).toEqual(recovered);
  const balance = { ...request, reference: "balance", amount: 525 };
  const [first, second] = await Promise.all([refunds.start(balance), refunds.start(balance)]);
  expect(first.status).toBe("succeeded");
  expect(second).toEqual(first);
  expect(await refunds.start({ ...request, reference: "extra", amount: 1 })).toEqual({
    status: "rejected",
  });
});

it("binds each refund to one paid session, original amount, currency, time and reference", async () => {
  const { request, refunds } = await paid();
  const original = await issue(refunds, request);
  const { payment } = request;
  for (const change of [
    { amount: 301 },
    { createdAt: request.createdAt + 1 },
    { payment: { ...payment, id: crypto.randomUUID() } },
    { payment: { ...payment, checkoutId: crypto.randomUUID() } },
    { payment: { ...payment, paymentId: crypto.randomUUID() } },
    { payment: { ...payment, amount: 999 } },
    { payment: { ...payment, currency: "USD" } },
  ]) {
    const changed = { ...request, ...change };
    await expect(refunds.start(changed)).rejects.toThrow(Error);
    await expect(refunds.read(changed, original.id)).rejects.toThrow(Error);
  }
  await expect(refunds.read(request, "another-id")).rejects.toThrow(Error);
  const other = makeTestPayments({ ...config, merchant: "Another club" });
  expect(await other.provider.refunds.start(request)).toEqual({ status: "rejected" });
  expect(await refunds.start(request)).toEqual(original);
});

it("does not spend the balance twice when two distinct refunds race", async () => {
  const { request, refunds } = await paid();
  const outcomes = await Promise.all([
    refunds.start({ ...request, amount: 500 }),
    refunds.start({ ...request, reference: "another", amount: 500 }),
  ]);
  expect(outcomes.map(({ status }) => status).sort()).toEqual(["rejected", "succeeded"]);
  const balance = await refunds.start({ ...request, reference: "remainder", amount: 325 });
  expect(balance.status).toBe("succeeded");
});

it("keeps failed refunds final but leaves the full amount available for a new reference", async () => {
  const { request, refunds } = await paid();
  const failing = makeTestPayments({ ...config, settings: { refund: "failed" } });
  const failed = await issue(failing.provider.refunds, request);
  expect(failed.status).toBe("failed");
  expect(await refunds.start(request)).toEqual(failed);
  expect(await refunds.read(request, failed.id)).toEqual(failed);
  const full = await refunds.start({ ...request, reference: "full", amount: 825 });
  expect(full.status).toBe("succeeded");
});
