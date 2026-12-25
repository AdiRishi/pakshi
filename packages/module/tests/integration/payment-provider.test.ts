import { afterEach, expect, it, vi } from "vitest";

import { day, openTheatre } from "../support/theatre.ts";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("sells through it, believes only what the company says when asked, and gives the money back", async () => {
  const theatre = await openTheatre();
  const { company } = theatre;
  const { id, url } = await theatre.start();
  const checkout = (await theatre.agree(url)) ?? "";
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

it("lets the buyer try again after a refused card, and takes the money once", async () => {
  const theatre = await openTheatre();
  const { company } = theatre;
  const { id, url } = await theatre.start();
  const first = (await theatre.agree(url)) ?? "";
  company.all.get(first)!.status = "declined";
  await theatre.comeBack(url);
  expect(await theatre.payment(id)).toMatchObject({ status: "unpaid" });

  const second = (await theatre.agree(url)) ?? "";
  expect(second).not.toBe(first);
  company.pay(second);
  await theatre.comeBack(url);
  expect(await theatre.payment(id)).toMatchObject({ status: "paid" });
  expect([...company.all.values()].filter(({ status }) => status === "paid")).toHaveLength(1);
});

it("gives the same page again without asking the company a second time", async () => {
  const theatre = await openTheatre();
  const { company } = theatre;
  const { id, url } = await theatre.start();
  const checkout = await theatre.agree(url);
  const { answer } = company;
  // As Paystack does for a name that it has seen.
  company.answer = async (request) =>
    request.method === "PUT" ? new Response("Duplicate", { status: 422 }) : answer(request);
  expect(await theatre.agree(url)).toBe(checkout);
  company.pay(checkout ?? "");
  expect(await theatre.agree(url)).toBeNull();
  expect(await theatre.payment(id)).toMatchObject({ status: "paid" });
});

it("lets the buyer pay on a new page when the company can't close the old one", async () => {
  const theatre = await openTheatre();
  const { company } = theatre;
  const { answer } = company;
  company.answer = async (request) =>
    request.url.endsWith("/close") ? new Response("No", { status: 500 }) : answer(request);
  const { id, url } = await theatre.start();
  const first = await theatre.agree(url);
  await theatre.advance(day);
  const second = (await theatre.agree(url)) ?? "";
  expect(second).not.toBe(first);
  company.pay(second);
  await theatre.comeBack(url);
  expect(await theatre.payment(id)).toMatchObject({ status: "paid" });
});

it("needs only the company's own ID in a notice, for money that comes and that goes back", async () => {
  const theatre = await openTheatre();
  const { company } = theatre;
  const { id, url } = await theatre.start();
  const checkout = (await theatre.agree(url)) ?? "";
  const notice = await company.say({ reference: `kite-${checkout}` });
  company.pay(checkout);
  await theatre.notify(notice);
  expect(await theatre.payment(id)).toMatchObject({ status: "paid", refunded: null });

  await theatre.refund(id, 500);
  await theatre.notify(notice);
  expect(await theatre.payment(id)).toMatchObject({ refunded: { $money: [500, "MUR"] } });
  expect(company.refunds).toHaveLength(1);
});

it("charges the saved card once for each month, and tells when the bank refuses", async () => {
  const theatre = await openTheatre();
  const { company } = theatre;
  const { id, url } = await theatre.start({ title: "Friend of the theatre", every: "month" });
  company.pay((await theatre.agree(url)) ?? "");
  await theatre.comeBack(url);
  const charges = () => [...company.all.values()].filter(({ kind }) => kind === "charges");

  await theatre.advance(32 * day);
  expect(charges()).toMatchObject([{ status: "paid", cents: 2000, currency: "MUR" }]);
  expect(await theatre.payment(id)).toMatchObject({
    subscription: { renewal: "automatic", lastPaymentFailed: false },
  });

  company.charges = "declined";
  await theatre.advance(31 * day);
  expect(await theatre.payment(id)).toMatchObject({ subscription: { lastPaymentFailed: true } });
});

it("waits when the company doesn't answer, tells staff, and finds the money later", async () => {
  const theatre = await openTheatre();
  const { company, line } = theatre;
  const { id, url } = await theatre.start();
  line.isCut = true;
  expect(await theatre.agree(url)).toBeNull();
  line.isCut = false;
  const checkout = (await theatre.agree(url)) ?? "";
  company.pay(checkout);
  line.isCut = true;
  await theatre.comeBack(url);
  await theatre.advance(day);
  expect(await theatre.payment(id)).toMatchObject({ status: "unpaid" });
  const alerts = JSON.stringify(await theatre.staff("money.alerts", {}));
  expect(alerts).toContain("The network is down");
  expect(alerts).not.toContain("test_right");

  line.isCut = false;
  await theatre.advance(day);
  expect(await theatre.payment(id)).toMatchObject({ status: "paid" });
  expect(await theatre.staff("money.alerts", {})).toEqual([]);
});

it("keeps the value that names the owner's account out of the books", async () => {
  const theatre = await openTheatre();
  const { url } = await theatre.start();
  await theatre.agree(url);
  // An author can name the key itself there. These are the first digits of the SHA-256 of "1234".
  expect(await theatre.rows("SELECT account FROM payments_attempts")).toEqual([
    { account: "test:hash:03ac674216f3e15c" },
  ]);
});

it("never accepts another amount than it asked for", async () => {
  const theatre = await openTheatre();
  const { company } = theatre;
  const { id, url } = await theatre.start();
  const checkout = (await theatre.agree(url)) ?? "";
  company.pay(checkout);
  company.all.get(checkout)!.cents = 20;
  await theatre.comeBack(url);
  await theatre.advance(day);
  expect(await theatre.payment(id)).toMatchObject({ status: "unpaid" });
  expect(JSON.stringify(await theatre.staff("money.alerts", {}))).toContain("0.20");
});
