import { Database } from "@repo/module/runtime";
import { expect, it } from "vitest";

import { day, openTheatre } from "../support/theatre.ts";

it("settles a signed notice only after Kitepay confirms payment and returns the full fare", async (context) => {
  const theatre = await openTheatre(context);
  const { company } = theatre;
  const { id, url } = await theatre.start();
  const checkout = await theatre.checkout(url);
  const real = await company.notice(checkout);

  expect(await theatre.notify({ ...real, headers: new Headers() })).toBe(400);
  // Kitepay did sign this one, and nobody has paid.
  expect(await theatre.notify(real)).toBe(200);
  expect(await theatre.payment(id)).toMatchObject({ status: "unpaid" });

  company.pay(checkout);
  expect(await theatre.notify(real)).toBe(200);
  expect(await theatre.payment(id)).toMatchObject({ status: "paid" });

  await theatre.refund(id);
  expect(company.refunds).toMatchObject([{ cents: 2000, currency: "MUR" }]);
  expect(await theatre.payment(id)).toMatchObject({ status: "refunded" });
});

it("lets the buyer try again after a refused card, and takes the money once", async (context) => {
  const theatre = await openTheatre(context);
  const { company } = theatre;
  const { id, url } = await theatre.start();
  const first = await theatre.checkout(url);
  expect(company.decline(first)).toBe(true);
  await theatre.comeBack(url);
  expect(await theatre.payment(id)).toMatchObject({ status: "unpaid" });

  const second = await theatre.checkout(url);
  expect(second).not.toBe(first);
  company.pay(second);
  await theatre.comeBack(url);
  expect(await theatre.payment(id)).toMatchObject({ status: "paid" });
  expect(company.paid).toMatchObject([{ id: second, cents: 2000, currency: "MUR" }]);
  expect(await theatre.staff("money.payment", { id })).toMatchObject({
    attempts: [{ state: "failed" }, { state: "paid", reference: `kite-${second}` }],
  });
});

it("reopens the same checkout when Kitepay refuses new checkouts", async (context) => {
  const theatre = await openTheatre(context);
  const { company } = theatre;
  const { id, url } = await theatre.start();
  const checkout = await theatre.checkout(url);
  company.refusesOpen = true;
  expect(await theatre.agree(url)).toBe(checkout);
  company.pay(checkout);
  expect(await theatre.agree(url)).toBeNull();
  expect(await theatre.payment(id)).toMatchObject({ status: "paid" });
});

it("lets the buyer pay on a new page when the company can't close the old one", async (context) => {
  const theatre = await openTheatre(context);
  const { company } = theatre;
  company.refusesClose = true;
  const { id, url } = await theatre.start();
  const first = await theatre.checkout(url);
  await theatre.advance(day);
  const second = await theatre.checkout(url);
  expect(second).not.toBe(first);
  company.pay(second);
  await theatre.comeBack(url);
  expect(await theatre.payment(id)).toMatchObject({ status: "paid" });
});

it("matches a payment and partial refund from a notice with only a Kitepay reference", async (context) => {
  const theatre = await openTheatre(context);
  const { company } = theatre;
  const { id, url } = await theatre.start();
  const checkout = await theatre.checkout(url);
  const notice = await company.say({ reference: `kite-${checkout}` });
  company.pay(checkout);
  await theatre.notify(notice);
  expect(await theatre.payment(id)).toMatchObject({ status: "paid", refunded: null });

  const restore = await theatre.backUp();
  await theatre.refund(id, 500);
  expect(company.refunds).toMatchObject([{ cents: 500, currency: "MUR" }]);
  await restore();
  expect(await theatre.payment(id)).toMatchObject({ refunded: null });
  await theatre.notify(notice);
  expect(await theatre.payment(id)).toMatchObject({ refunded: { $money: [500, "MUR"] } });
  expect(company.refunds).toHaveLength(1);
});

it("charges the saved card once for each month, and tells when the bank refuses", async (context) => {
  const theatre = await openTheatre(context);
  const { company } = theatre;
  const { id, url } = await theatre.start({ title: "Friend of the theatre", every: "month" });
  company.pay(await theatre.checkout(url));
  await theatre.comeBack(url);

  await theatre.advance(31 * day);
  expect(company.renewals).toMatchObject([{ status: "paid", cents: 2000, currency: "MUR" }]);
  expect(await theatre.payment(id)).toMatchObject({
    subscription: { renewal: "automatic", lastPaymentFailed: false },
  });

  company.charges = "declined";
  await theatre.advance(30 * day);
  expect(company.renewals).toMatchObject([{ status: "paid" }, { status: "declined" }]);
  expect(await theatre.payment(id)).toMatchObject({ subscription: { lastPaymentFailed: true } });
});

it("waits when the company doesn't answer, tells staff, and finds the money later", async (context) => {
  const theatre = await openTheatre(context);
  const { company } = theatre;
  const { id, url } = await theatre.start();
  company.offline = true;
  expect(await theatre.agree(url)).toBeNull();
  company.offline = false;
  const checkout = await theatre.checkout(url);
  company.pay(checkout);
  company.offline = true;
  await theatre.comeBack(url);
  await theatre.advance(day);
  expect(await theatre.payment(id)).toMatchObject({ status: "unpaid" });
  const alerts = await theatre.staff("money.alerts", {});
  expect(alerts).toContainEqual(
    expect.objectContaining({ payment: id, words: expect.stringContaining("The network is down") }),
  );
  expect(JSON.stringify(alerts)).not.toContain("test_right");

  company.offline = false;
  await theatre.advance(day);
  expect(await theatre.payment(id)).toMatchObject({ status: "paid" });
  expect(await theatre.staff("money.alerts", {})).toEqual([]);
});

it("holds a payment after a merchant change without revealing either key to staff", async (context) => {
  const theatre = await openTheatre(context);
  const { company, settings } = theatre;
  const { id, url } = await theatre.start();
  const checkout = await theatre.checkout(url);
  const original = settings.KITEPAY_MERCHANT;
  settings.KITEPAY_MERCHANT = "replacement-merchant";
  company.pay(checkout);
  await theatre.comeBack(url);
  expect(await theatre.payment(id)).toMatchObject({ status: "unpaid" });
  const alerts = await theatre.staff("money.alerts", {});
  expect(alerts).toMatchObject([{ payment: id }]);
  expect(JSON.stringify(alerts)).not.toContain(original);
  expect(JSON.stringify(alerts)).not.toContain(settings.KITEPAY_MERCHANT);

  settings.KITEPAY_MERCHANT = original;
  await theatre.advance(day);
  expect(await theatre.payment(id)).toMatchObject({ status: "paid" });
  expect(await theatre.staff("money.alerts", {})).toEqual([]);
});

it("recovers the same paid checkout after a restore and a repeated notice", async (context) => {
  const theatre = await openTheatre(context);
  const { company } = theatre;
  const { id, url } = await theatre.start();
  const checkout = await theatre.checkout(url);
  const restore = await theatre.backUp();
  company.pay(checkout);
  const notice = await company.notice(checkout);
  await theatre.notify(notice);
  expect(await theatre.payment(id)).toMatchObject({ status: "paid" });

  await restore();
  expect(await theatre.payment(id)).toMatchObject({ status: "unpaid" });
  await theatre.notify(notice);
  await theatre.notify(notice);
  expect(await theatre.staff("money.payment", { id })).toMatchObject({
    standing: "paid",
    attempts: [{ state: "paid", reference: `kite-${checkout}`, amount: { $money: [2000, "MUR"] } }],
  });
  expect(company.paid).toMatchObject([{ id: checkout, cents: 2000, currency: "MUR" }]);
});

it("leaves a short payment unpaid and tells staff how much Kitepay received", async (context) => {
  const theatre = await openTheatre(context);
  const { company } = theatre;
  const { id, url } = await theatre.start();
  const checkout = await theatre.checkout(url);
  company.pay(checkout, 20);
  await theatre.comeBack(url);
  await theatre.advance(day);
  expect(await theatre.payment(id)).toMatchObject({ status: "unpaid" });
  expect(await theatre.staff("money.alerts", {})).toMatchObject([
    { payment: id, words: expect.stringContaining("0.20") },
  ]);
});

it("recognizes an earlier Kitepay checkout when the buyer pays after an upgrade", async (context) => {
  const theatre = await openTheatre(context);
  const { id, url } = await theatre.start();
  const checkout = await theatre.checkout(url);
  // This is how earlier releases stored Kitepay merchant 1234 with test keys.
  await theatre.during(
    Database.use(
      ({ sql }) =>
        sql`UPDATE payments_attempts SET account = 'test:hash:03ac674216f3e15c' WHERE id = ${checkout}`,
    ),
  );

  theatre.settings.KITEPAY_MERCHANT = "1234";
  theatre.company.pay(checkout);
  await theatre.comeBack(url);
  expect(await theatre.staff("money.payment", { id })).toMatchObject({
    standing: "paid",
    attempts: [{ state: "paid", reference: `kite-${checkout}` }],
  });
});
