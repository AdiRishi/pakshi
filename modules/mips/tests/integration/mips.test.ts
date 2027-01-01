import { checkoutOf, Connection, providerCases } from "@repo/payments/provider-cases";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as TestClock from "effect/testing/TestClock";
import { expect, it } from "vitest";

import { make } from "../../src/index.ts";
import { PretendMips } from "../pretend-mips.ts";

const withPassword = (password: string, currencies = "MUR, eur") =>
  make({
    MIPS_MERCHANT_ID: Redacted.make("walks-merchant"),
    MIPS_ENTITY_ID: Redacted.make("walks-entity"),
    MIPS_OPERATOR_ID: Redacted.make("walks-operator"),
    MIPS_OPERATOR_PASSWORD: Redacted.make("operator-password"),
    MIPS_USERNAME: Redacted.make("walks"),
    MIPS_PASSWORD: Redacted.make(password),
    MIPS_SALT: Redacted.make("salt"),
    MIPS_CIPHER_KEY: Redacted.make("cipher"),
    MIPS_CURRENCIES: Redacted.make(currencies),
  });
const provider = withPassword("right-password");

providerCases(
  () => ({ provider, withWrongKey: withPassword("wrong-password"), company: new PretendMips() }),
  {
    currency: "MUR",
    amounts: [
      { currency: "MUR", minorUnits: 1999, asked: "19.99" },
      { currency: "EUR", minorUnits: 100, asked: "1" },
    ],
  },
);

const start = () => {
  const mips = new PretendMips();
  const connection = new Connection(mips);
  return { mips, connection, run: connection.run, fail: connection.fail };
};

const checkoutId = "7d880775-df21-4dba-8256-f0d2a79db611";
const orderId = "7fjk7xlr24oir13djcy2f88wh";

it.each([
  { problem: "a timeout", response: null },
  {
    problem: "HTTP 408",
    response: {
      status: 408,
      body: JSON.stringify({ operation_status: "fail", operation_details: "Timeout" }),
    },
  },
  { problem: "an unreadable HTTP 400", response: { status: 400, body: "Bad request" } },
])("accepts a retried payment notice after $problem during decryption", async ({ response }) => {
  const { mips, connection, run, fail } = start();
  const notice = await mips.notice(checkoutId);
  if (response) mips.decryptFailure = new Response(response.body, { status: response.status });
  else connection.line = "unreachable";
  expect(await fail(provider.readNotice(notice))).toMatchObject({ _tag: "ProviderUnclear" });
  mips.decryptFailure = null;
  connection.line = "fine";
  expect(await run(provider.readNotice(notice))).toEqual({ id: checkoutId });
});

it("opens the mIPS frame and refuses a lookalike host on return", async () => {
  const { mips, run, fail } = start();
  const checkout = checkoutOf("MUR", { id: checkoutId });
  const { entrance } = await run(provider.open(checkout));
  expect(entrance).toEqual({
    kind: "frame",
    url: "https://go.mips.mu/mipsit.php?c=7fjk7xlr24oir13djcy2f88wh&smid=walks",
  });
  mips.orders[0]!.order_link = "https://go.mips.mu.evil.example/mipsit.php";
  expect(await fail(provider.open(checkout))).toMatchObject({ _tag: "ProviderUnclear" });
});

it("refuses to reopen an order with a changed price or missing payment link", async () => {
  const { mips, run, fail } = start();
  const checkout = checkoutOf("MUR");
  await run(provider.open(checkout));
  const changed = { ...checkout, amount: { minorUnits: 1900, currency: "MUR" } };
  expect(await fail(provider.open(changed))).toMatchObject({ _tag: "ProviderUnclear" });
  mips.orders[0]!.order_link = null;
  expect(await fail(provider.open(checkout))).toMatchObject({ _tag: "ProviderUnclear" });
  expect(mips.orders).toHaveLength(1);
});

it("refuses to reopen a cancelled order after losing the cancellation reply", async () => {
  const { connection, run, fail } = start();
  const checkout = checkoutOf("MUR");
  await run(provider.open(checkout));
  connection.line = "lost";
  expect(await fail(provider.close(checkout))).toMatchObject({ _tag: "ProviderUnclear" });
  connection.line = "fine";
  expect(await run(provider.look(checkout))).toMatchObject({
    state: "failed",
    reason: { said: "cancelled" },
  });
  expect(await run(provider.close(checkout))).toMatchObject({ state: "failed" });
  expect(await fail(provider.open(checkout))).toMatchObject({ _tag: "ProviderRefused" });
});

it("finds payment after mIPS refuses cancellation five days past expiry", async () => {
  const { mips, run, fail } = start();
  mips.refusesCancellation = true;
  const checkout = checkoutOf("MUR", {
    id: checkoutId,
    expiresAt: new Date("2026-12-19T10:35:00Z"),
  });
  await run(
    TestClock.setTime(Date.parse("2026-12-19T10:00:00Z")).pipe(
      Effect.andThen(provider.open(checkout)),
    ),
  );
  mips.decline(checkout.id);
  const fiveDaysLater = TestClock.setTime(Date.parse("2026-12-24T10:35:00Z"));
  expect(await run(fiveDaysLater.pipe(Effect.andThen(provider.look(checkout))))).toEqual({
    state: "open",
  });
  expect(await fail(fiveDaysLater.pipe(Effect.andThen(provider.close(checkout))))).toMatchObject({
    _tag: "ProviderUnclear",
  });
  mips.lookup = {
    orders: [
      {
        id_order: orderId,
        order_status: "success",
        amount: 20,
        currency: "MUR",
        last_transaction_date: "2026-12-25 13:58:00",
      },
    ],
  };
  expect(await run(provider.look(checkout))).toEqual({
    state: "paid",
    amount: checkout.amount,
    at: new Date("2026-12-25T09:58:00Z"),
    reference: orderId,
    method: null,
  });
});

const paidOrder = {
  id_order: orderId,
  order_status: "success",
  amount: 1999,
  currency: "MUR",
};
const small = checkoutOf("MUR", {
  id: checkoutId,
  amount: { minorUnits: 1999, currency: "MUR" },
});

it("keeps MUR 1,999 distinct from MUR 19.99 regardless of the quote", async () => {
  const { mips, run } = start();
  mips.lookup = { orders: [paidOrder] };
  expect(await run(provider.look(small))).toMatchObject({
    state: "paid",
    amount: { minorUnits: 199900, currency: "MUR" },
  });
  mips.lookup = { orders: [{ ...paidOrder, amount: 19.99, currency: "EUR" }] };
  expect(await run(provider.look(small))).toMatchObject({
    state: "paid",
    amount: { minorUnits: 1999, currency: "EUR" },
  });
});

it.each([
  { problem: "an unknown envelope", response: { answer: { orders: [paidOrder] } } },
  { problem: "another order", response: { orders: [{ ...paidOrder, id_order: "another" }] } },
  {
    problem: "conflicting results",
    response: { orders: [paidOrder, { ...paidOrder, order_status: "waiting" }] },
  },
  { problem: "fractional cents", response: { orders: [{ ...paidOrder, amount: 19.991 }] } },
  { problem: "a currency symbol", response: { orders: [{ ...paidOrder, currency: "Rs" }] } },
  { problem: "an unknown currency", response: { orders: [{ ...paidOrder, currency: "EUO" }] } },
  { problem: "a zero-decimal currency", response: { orders: [{ ...paidOrder, currency: "JPY" }] } },
])("leaves a payment unresolved when mIPS returns $problem", async ({ response }) => {
  const { mips, fail } = start();
  mips.lookup = response;
  expect(await fail(provider.look(small))).toMatchObject({ _tag: "ProviderUnclear" });
});

it("requires the buyer for each MUR 1,500 renewal and leaves refunds to staff", async () => {
  const { mips, run, fail } = start();
  const amount = { minorUnits: 150000, currency: "MUR" };
  const checkout = checkoutOf("MUR", { amount, lines: [{ title: "Music school", amount }] });
  await run(provider.open(checkout));
  expect(mips.amountOf(checkout.id)).toBe("1500");
  expect(await run(provider.look(checkout))).toEqual({ state: "open" });
  mips.pay(checkout.id);
  const first = await run(provider.look(checkout));
  if (first?.state !== "paid") throw new Error("Expected the first period to be paid.");
  expect(first.amount).toEqual({ minorUnits: 150000, currency: "MUR" });
  expect(first.method).toBeNull();
  const next = checkoutOf("MUR", { amount, lines: checkout.lines });
  await run(provider.open(next));
  expect(await run(provider.look(next))).toEqual({ state: "open" });
  expect(provider.renewals.kind).toBe("by_link");
  expect(mips.amountOf(next.id)).toBe("1500");
  mips.pay(next.id);
  expect(await run(provider.look(next))).toMatchObject({ state: "paid", amount, method: null });
  const refund = { id: "return", payment: first.reference, amount };
  expect(await fail(provider.refund(refund))).toMatchObject({ _tag: "ProviderRefused" });
  expect(await run(provider.lookRefund(refund))).toBeNull();
});

it("routes duplicate JSON and form notices to the same checkout and ignores foreign orders", async () => {
  const { mips, run } = start();
  const text = mips.encrypted(orderId, "u+7/Bw==");
  const read = (body: string) => run(provider.readNotice({ headers: new Headers(), body }));
  const json = JSON.stringify({ crypted_callback: text });
  expect(await read(json)).toEqual({ id: checkoutId });
  // Some senders leave the signs of base64 as they are.
  expect(await read("crypted_callback=u%2B7%2FBw%3D%3D")).toEqual({ id: checkoutId });
  expect(await read(`crypted_callback=${text}`)).toEqual({ id: checkoutId });
  const foreign = mips.encrypted("INV-00011");
  expect(await read(JSON.stringify({ crypted_callback: foreign }))).toBeNull();
  expect(await read(json)).toEqual({ id: checkoutId });
});

it.each(["Rs, JPY", "EUO"])(
  "rejects settings with no usable order currency in %s",
  async (currencies) => {
    const { fail } = start();
    const invalid = withPassword("right-password", currencies);
    expect(await fail(invalid.check)).toMatchObject({ _tag: "ProviderRefused" });
  },
);

it("refuses disabled currencies before creating an order", async () => {
  const { mips, run, fail } = start();
  const onlyRupees = withPassword("right-password", "MUR");
  await run(onlyRupees.check);
  expect(["MUR", "EUR"].map((currency) => onlyRupees.takes?.(currency))).toEqual([true, false]);
  expect(await fail(onlyRupees.open(checkoutOf("EUR")))).toMatchObject({
    _tag: "ProviderRefused",
  });
  expect(mips.orders).toEqual([]);
  await run(onlyRupees.open(checkoutOf("MUR")));
  expect(mips.orders).toHaveLength(1);
});
