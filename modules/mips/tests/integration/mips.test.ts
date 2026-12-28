import { checkoutOf, Connection, providerCases } from "@repo/payments/provider-cases";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Redacted from "effect/Redacted";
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
  const { run, fail } = new Connection(mips);
  return { mips, run, fail };
};

it.each([
  [408, JSON.stringify({ operation_status: "fail", operation_details: "Timeout" })],
  [400, "Bad request"],
] as const)(
  "keeps a payment notice for another check after an inconclusive HTTP %i",
  async (status, body) => {
    const mips = new PretendMips();
    const connection = new Connection(mips);
    const checkout = checkoutOf("MUR");
    await connection.run(provider.open(checkout));
    mips.pay(checkout.id);
    const notice = await mips.notice(checkout.id);
    const unavailable = provider.readNotice(notice).pipe(
      Effect.provideService(FetchHttpClient.Fetch, async () => new Response(body, { status })),
      Effect.flip,
    );
    expect(await Effect.runPromise(unavailable)).toMatchObject({ _tag: "ProviderUnclear" });
    expect(await connection.run(provider.readNotice(notice))).toMatchObject({ id: checkout.id });
  },
);

it("shows mIPS's own page in a frame, and no other", async () => {
  const { mips, run, fail } = start();
  const checkout = checkoutOf("MUR", { id: "7d880775-df21-4dba-8256-f0d2a79db611" });
  const { entrance } = await run(provider.open(checkout));
  expect(entrance).toEqual({
    kind: "frame",
    url: "https://go.mips.mu/mipsit.php?c=7fjk7xlr24oir13djcy2f88wh&smid=walks",
  });
  mips.orders[0]!.order_link = "https://go.mips.mu.evil.example/mipsit.php";
  expect(await fail(provider.open(checkout))).toMatchObject({ _tag: "ProviderUnclear" });
});

it("lets nobody pay an order that it closed", async () => {
  const { run } = start();
  const checkout = checkoutOf("MUR");
  await run(provider.open(checkout));
  expect(await run(provider.close(checkout))).toMatchObject({ state: "failed" });
  expect(await run(provider.look(checkout))).toMatchObject({ state: "failed" });
});

it("keeps looking for money if mIPS doesn't cancel the order", async () => {
  const { mips, run, fail } = start();
  mips.quirks.cancels = false;
  const checkout = checkoutOf("MUR", {
    id: "7d880775-df21-4dba-8256-f0d2a79db611",
    expiresAt: new Date("2026-12-19T10:35:00Z"),
  });
  await run(provider.open(checkout));
  mips.decline(checkout.id);
  expect(await fail(provider.close(checkout))).toMatchObject({ _tag: "ProviderUnclear" });
  mips.pay(checkout.id);
  expect(await run(provider.look(checkout))).toEqual({
    state: "paid",
    amount: checkout.amount,
    at: new Date("2026-12-25T09:58:00Z"),
    reference: "7fjk7xlr24oir13djcy2f88wh",
    method: null,
  });
});

const paidOrder = {
  id_order: "7fjk7xlr24oir13djcy2f88wh",
  order_status: "success",
  amount: 1999,
  currency: "MUR",
};
const small = checkoutOf("MUR", {
  id: "7d880775-df21-4dba-8256-f0d2a79db611",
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
  { answer: { orders: [paidOrder] } },
  { orders: [{ ...paidOrder, id_order: "another" }] },
  { orders: [{ ...paidOrder, amount: 19.991 }] },
])("keeps inconclusive order evidence unresolved (%j)", async (response) => {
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
  expect(first.method).toBeNull();
  const next = checkoutOf("MUR", { amount, lines: checkout.lines });
  await run(provider.open(next));
  expect(await run(provider.look(next))).toEqual({ state: "open" });
  expect(provider.renewals.kind).toBe("by_link");
  expect(provider.schedules).toBeUndefined();
  expect(provider.history).toBeNull();
  expect(provider.payouts).toBeNull();
  expect(
    await fail(provider.refund({ id: "return", payment: first.reference, amount })),
  ).toMatchObject({ _tag: "ProviderRefused" });
  expect(
    await run(provider.lookRefund({ id: "return", payment: first.reference, amount })),
  ).toBeNull();
});

it("opens a notice in each form that mIPS may send it", async () => {
  const { mips, run } = start();
  const { id } = checkoutOf("MUR");
  const { body } = await mips.notice(id);
  const text = new URLSearchParams(body).get("crypted_callback") ?? "";
  const read = (form: string) => run(provider.readNotice({ headers: new Headers(), body: form }));
  expect(await read(JSON.stringify({ crypted_callback: text }))).toEqual({ id });
  // Some senders leave the signs of base64 as they are.
  expect(text).toContain("+");
  expect(await read(`crypted_callback=${text}`)).toEqual({ id });
  const foreign = mips.encrypted("INV-00011");
  expect(await read(JSON.stringify({ crypted_callback: foreign }))).toBeNull();
});

it("can't tell whether a notice is genuine while mIPS doesn't answer", async () => {
  const mips = new PretendMips();
  const connection = new Connection(mips);
  const { headers, body } = await mips.notice(checkoutOf("MUR").id);
  connection.line = "unreachable";
  expect(await connection.fail(provider.readNotice({ headers, body }))).toMatchObject({
    _tag: "ProviderUnclear",
  });
});

it("asks mIPS for no payment in a currency that the merchant's settings leave out", async () => {
  const { mips, run, fail } = start();
  const onlyRupees = withPassword("right-password", "MUR");
  await run(onlyRupees.check);
  expect(["MUR", "EUR"].map((currency) => onlyRupees.takes?.(currency))).toEqual([true, false]);
  expect(await fail(onlyRupees.open(checkoutOf("EUR")))).toMatchObject({
    _tag: "ProviderRefused",
    message: "The settings for mIPS don't include EUR.",
  });
  expect(mips.orders).toEqual([]);
  await run(onlyRupees.open(checkoutOf("MUR")));
  expect(mips.orders).toHaveLength(1);
});
