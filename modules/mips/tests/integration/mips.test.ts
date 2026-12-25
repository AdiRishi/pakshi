import { checkoutOf, Connection, providerCases } from "@repo/payments/provider-cases";
import * as Redacted from "effect/Redacted";
import { expect, it } from "vitest";

import { make } from "../../src/index.ts";
import { PretendMips } from "../pretend-mips.ts";

const withPassword = (password: string) =>
  make({
    MIPS_MERCHANT_ID: Redacted.make("walks-merchant"),
    MIPS_ENTITY_ID: Redacted.make("walks-entity"),
    MIPS_OPERATOR_ID: Redacted.make("walks-operator"),
    MIPS_OPERATOR_PASSWORD: Redacted.make("operator-password"),
    MIPS_USERNAME: Redacted.make("walks"),
    MIPS_PASSWORD: Redacted.make(password),
    MIPS_SALT: Redacted.make("salt"),
    MIPS_CIPHER_KEY: Redacted.make("cipher"),
    MIPS_CURRENCIES: Redacted.make("MUR, eur"),
  });
const provider = withPassword("right-password");

providerCases(
  () => ({ provider, withWrongKey: withPassword("wrong-password"), company: new PretendMips() }),
  {
    currency: "MUR",
    amounts: [
      { currency: "MUR", minor: 1999, asked: "19.99" },
      { currency: "EUR", minor: 100, asked: "1" },
    ],
  },
);

const start = () => {
  const mips = new PretendMips();
  const { run, fail } = new Connection(mips);
  return { mips, run, fail };
};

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
  const { mips, run } = start();
  const checkout = checkoutOf("MUR");
  await run(provider.open(checkout));
  expect(await run(provider.close(checkout))).toMatchObject({ state: "failed" });
  expect(mips.pay(checkout.id)).toBe(false);
});

it("keeps looking for money if mIPS doesn't cancel the order", async () => {
  const { mips, run } = start();
  mips.quirks.cancels = false;
  const checkout = checkoutOf("MUR", { expiresAt: new Date("2026-12-25T10:35:00Z") });
  await run(provider.open(checkout));
  expect(await run(provider.close(checkout))).toEqual({
    state: "abandoned",
    lateUntil: new Date("2026-12-29T10:35:00Z"),
  });
  mips.pay(checkout.id);
  expect(await run(provider.look(checkout))).toEqual({
    state: "paid",
    // mIPS writes the time in Mauritius.
    at: new Date("2026-12-25T09:58:00Z"),
    reference: mips.orders[0]?.id_order,
    method: null,
  });
});

it("understands an amount in cents, and believes no other amount", async () => {
  const { mips, run, fail } = start();
  mips.quirks.minorAmounts = true;
  const checkout = checkoutOf("MUR");
  await run(provider.open(checkout));
  mips.pay(checkout.id);
  expect(await run(provider.look(checkout))).toMatchObject({ state: "paid" });
  const dearer = { ...checkout, amount: { minor: 9000, currency: "MUR" } };
  expect(await fail(provider.look(dearer))).toMatchObject({ _tag: "ProviderUnclear" });
});

it("opens a notice in each form that mIPS may send it", async () => {
  const { mips, run } = start();
  const { id } = checkoutOf("MUR");
  const { body } = await mips.notice(id);
  const text = new URLSearchParams(body).get("crypted_callback") ?? "";
  const read = (form: string) => run(provider.readNotice({ headers: new Headers(), body: form }));
  expect(await read(JSON.stringify({ crypted_callback: text }))).toEqual({ about: "checkout", id });
  // Some senders leave the signs of base64 as they are.
  expect(text).toContain("+");
  expect(await read(`crypted_callback=${text}`)).toEqual({ about: "checkout", id });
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
