import { expect, it } from "vitest";

import type { Checkout, PaymentProvider } from "../provider/provider.ts";
import { Connection, now, type PretendCompany } from "./pretend.ts";

export { Connection, now, type PretendCompany };

/** A map and postage, for 20 of the currency. */
export const checkoutOf = (currency: string, change: Partial<Checkout> = {}): Checkout => ({
  id: crypto.randomUUID(),
  amount: { minorUnits: 2000, currency },
  lines: [
    { title: "Printed map", amount: { minorUnits: 1750, currency } },
    { title: "Postage", amount: { minorUnits: 250, currency } },
  ],
  buyer: { email: "asha@home.example", name: "Asha Rao" },
  returnUrl: "https://walks.example/pakshi/pay/1",
  expiresAt: new Date(now.getTime() + 35 * 60_000),
  language: "en-GB",
  agreement: null,
  reference: null,
  ...change,
});

interface Subject {
  readonly provider: PaymentProvider;
  /** The same provider with a key that the company doesn't know. */
  readonly withWrongKey: PaymentProvider;
  readonly company: PretendCompany;
}

/** What Pakshi relies on, whoever collects the money. */
export function providerCases(
  open: () => Subject,
  {
    currency,
    amounts,
  }: {
    readonly currency: string;
    /** What people say, and what this company wants to read. */
    readonly amounts: readonly {
      readonly currency: string;
      readonly minorUnits: number;
      readonly asked: string;
    }[];
  },
) {
  const start = () => {
    const subject = open();
    return { ...subject, connection: new Connection(subject.company) };
  };

  it("makes one payment, however often it is opened", async () => {
    const { provider, company, connection } = start();
    const checkout = checkoutOf(currency);
    const [first, second] = await Promise.all([
      connection.run(provider.open(checkout)),
      connection.run(provider.open(checkout)),
    ]);
    expect(second).toEqual(first);
    expect(await connection.run(provider.open(checkout))).toEqual(first);
    expect(company.payments(checkout.id)).toBe(1);
    expect(await connection.run(provider.look(checkout))).toEqual({ state: "open" });
  });

  /** Nobody knows whether the company did it, so it must be neither done nor refused. */
  const unclear = { _tag: "ProviderUnclear", keyRefused: false };

  it("doesn't guess after a timeout, and then finds out what happened", async () => {
    const { provider, company, connection } = start();
    const checkout = checkoutOf(currency);
    connection.line = "unreachable";
    expect(await connection.fail(provider.open(checkout))).toMatchObject(unclear);
    connection.line = "broken";
    expect(await connection.fail(provider.open(checkout))).toMatchObject(unclear);
    connection.line = "fine";
    expect(await connection.run(provider.look(checkout))).toBeNull();

    connection.line = "lost";
    const another = await connection.fail(provider.open(checkout));
    expect(another).toMatchObject(unclear);
    connection.line = "fine";
    expect(await connection.run(provider.look(checkout))).toEqual({ state: "open" });
    await connection.run(provider.open(checkout));
    expect(company.payments(checkout.id)).toBe(1);
  });

  it("says that the key is refused, and never repeats it", async () => {
    const { withWrongKey, connection } = start();
    const checkout = checkoutOf(currency);
    for (const attempt of [
      withWrongKey.open(checkout),
      withWrongKey.look(checkout),
      withWrongKey.check,
    ]) {
      const error = await connection.fail(attempt);
      expect(error).toMatchObject({ _tag: "ProviderUnclear", keyRefused: true });
      expect(JSON.stringify(error)).not.toMatch(/wrong-/u);
    }
  });

  it("closes a checkout, unless the buyer pays at that moment", async () => {
    let asked = Infinity;
    // The buyer pays just before each of the questions that closing takes, and once after them.
    for (let question = 1; question <= asked + 1; question += 1) {
      const { provider, company, connection } = start();
      const checkout = checkoutOf(currency);
      await connection.run(provider.open(checkout));
      let paid = false;
      connection.questions = 0;
      connection.before = { question, run: () => void (paid = company.pay(checkout.id)) };
      const standing = await connection.run(provider.close(checkout));
      asked = connection.questions;
      expect(paid ? ["paid"] : ["failed", "abandoned"]).toContain(standing.state);
    }
  });

  it("believes a notice only if the company sent it", async ({ skip }) => {
    const { provider, company, connection } = start();
    if (!company.notice) return skip("The company sends none.");
    const checkout = checkoutOf(currency);
    const { reference } = await connection.run(provider.open(checkout));
    company.pay(checkout.id);
    const standing = await connection.run(provider.look(checkout));
    const { headers, body } = await company.notice(checkout.id);
    const names = [
      { id: checkout.id },
      { reference },
      standing?.state === "paid" && { reference: standing.reference },
    ];
    expect(names).toContainEqual(await connection.run(provider.readNotice({ headers, body })));
    const changed = body.replace(/[a-z0-9](?=[^a-z0-9]*$)/iu, (sign) => (sign === "0" ? "1" : "0"));
    for (const forgery of [
      { headers, body: changed },
      { headers: new Headers(), body: "{}" },
    ]) {
      const error = await connection.fail(provider.readNotice(forgery));
      expect(error._tag).toBe("NoticeForged");
    }
  });

  it("says the amount that the company has, and not the one that it was asked for", async () => {
    const { provider, company, connection } = start();
    const checkout = checkoutOf(currency);
    await connection.run(provider.open(checkout));
    company.pay(checkout.id);
    const less = { ...checkout, amount: { minorUnits: 1900, currency } };
    expect(await connection.run(provider.look(less))).toMatchObject({
      state: "paid",
      amount: checkout.amount,
    });
  });

  it("charges a saved card once, also if the first answer is lost", async ({ skip }) => {
    const { provider, company, connection } = start();
    if (provider.renewals.kind === "by_link") return skip("The buyer pays each renewal.");
    const amount = { minorUnits: 2000, currency };
    const agreement = {
      every: "month",
      amount,
      most: amount,
      description: "A map a month",
    } as const;
    const checkout = checkoutOf(currency, { agreement });
    await connection.run(provider.open(checkout));
    company.pay(checkout.id);
    const standing = await connection.run(provider.look(checkout));
    if (standing?.state !== "paid" || !standing.method) throw new Error("It saved no card.");
    const { id, buyer } = checkoutOf(currency);
    const charge = { id, buyer, amount, description: "A map", method: standing.method };
    expect(await connection.run(provider.lookCharge(charge))).toBeNull();
    for (const line of ["broken", "lost"] as const) {
      connection.line = line;
      expect(await connection.fail(provider.charge(charge))).toMatchObject(unclear);
    }
    connection.line = "fine";
    for (const question of [provider.charge(charge), provider.charge(charge)])
      expect(["paid", "processing"]).toContain((await connection.run(question)).state);
    expect(await connection.run(provider.lookCharge(charge))).not.toBeNull();
    expect(company.payments(id)).toBe(1);
  });

  it("gives money back once, also if the first answer is lost", async ({ skip }) => {
    const { provider, company, connection } = start();
    if (!provider.refunds) return skip("The owner gives money back at the company.");
    const checkout = checkoutOf(currency);
    await connection.run(provider.open(checkout));
    company.pay(checkout.id);
    const standing = await connection.run(provider.look(checkout));
    if (standing?.state !== "paid") throw new Error("Nobody has paid.");
    const refund = {
      id: crypto.randomUUID(),
      payment: standing.reference,
      amount: { minorUnits: 500, currency },
    };
    expect(await connection.run(provider.lookRefund(refund))).toBeNull();
    for (const line of ["broken", "lost"] as const) {
      connection.line = line;
      expect(await connection.fail(provider.refund(refund))).toMatchObject(unclear);
    }
    connection.line = "fine";
    for (const question of [provider.refund(refund), provider.refund(refund)])
      expect(["done", "processing"]).toContain((await connection.run(question)).state);
    // Pakshi finds out from this that the money went back for something else.
    const less = { ...refund, amount: { minorUnits: 400, currency } };
    const known = await connection.run(provider.lookRefund(less));
    expect(known).not.toBeNull();
    expect(known?.state === "done" ? known.amount : refund.amount).toEqual(refund.amount);
    expect(company.refunds).toHaveLength(1);
    // Under another ID, Pakshi would count it as a second one.
    for (const { id } of await connection.run(provider.takenBack(refund.payment)))
      expect(id).toBe(refund.id);
  });

  it("says that it is paid only when the money can't fail to come", async ({ skip }) => {
    const { provider, company, connection } = start();
    if (!company.payLater) return skip("Money is never on its way there.");
    const checkout = checkoutOf(currency);
    await connection.run(provider.open(checkout));
    company.payLater(checkout.id);
    expect(await connection.run(provider.look(checkout))).toEqual({ state: "processing" });
  });

  it("doesn't take a refused card for a payment", async ({ skip }) => {
    const { provider, company, connection } = start();
    if (!company.decline) return skip("The company doesn't tell.");
    const checkout = checkoutOf(currency);
    await connection.run(provider.open(checkout));
    company.decline(checkout.id);
    const standing = await connection.run(provider.look(checkout));
    expect(["open", "failed"]).toContain(standing?.state);
  });

  it("says what was paid lately", async ({ skip }) => {
    const { provider, company, connection } = start();
    if (!provider.history) return skip("The company can't say.");
    const paid = checkoutOf(currency);
    await connection.run(provider.open(checkoutOf(currency)));
    const { reference } = await connection.run(provider.open(paid));
    company.pay(paid.id);
    const { email } = paid.buyer;
    const lately = await connection.run(provider.history(now));
    expect(lately).toMatchObject({
      paid: [{ id: paid.id, reference, amount: paid.amount, email }],
      takenBack: [],
    });
    const payment = lately.paid[0]?.payment;
    if (payment == null) return;
    const standing = await connection.run(provider.look(paid));
    expect(standing).toMatchObject({ state: "paid", reference: payment });
  });

  it.each(amounts)("asks for $asked when somebody owes $minorUnits $currency", async (example) => {
    const { provider, company, connection } = start();
    const amount = { minorUnits: example.minorUnits, currency: example.currency };
    const checkout = checkoutOf(currency, { amount, lines: [{ title: "Printed map", amount }] });
    const { reference } = await connection.run(provider.open(checkout));
    expect(company.amountOf(checkout.id)).toBe(example.asked);
    company.pay(checkout.id);
    for (const known of [checkout, { ...checkout, reference }])
      expect(await connection.run(provider.look(known))).toMatchObject({ state: "paid", amount });
  });
}
