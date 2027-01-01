import { publish, saveDraft } from "@repo/data";
import * as Effect from "effect/Effect";
import { assert, expect, it } from "vitest";

import {
  browserOf,
  business,
  checkBooks,
  createRecord,
  listOf,
  notify,
  startAs,
} from "../people.ts";
import { day, definition, money, openSite, type TestSite } from "../site.ts";

const place = { creates: { bookings: [{ day: "2027-04-01" }] } };
const email = "asha@home.example";

const booksAgree = async (site: TestSite) => {
  const { bank, ours } = await checkBooks(site);
  expect(ours).toEqual(bank);
  expect(site.failures).toEqual([]);
};

it("charges a private price only after publication and only to someone who can read it", async () => {
  const site = await openSite({
    definition: {
      ...definition,
      collections: {
        ...definition.collections,
        classes: {
          made: "content",
          fields: {
            fee: { kind: "money", currency: "GBP" },
            member: { kind: "money", currency: "GBP", private: true },
          },
        },
      },
    },
  });
  const entry = { collection: "classes", id: "pottery" };
  const { revision } = await site.during(
    saveDraft({
      ...entry,
      language: null,
      revision: null,
      values: { fee: money(2000), member: money(1200) },
    }),
  );
  const asha = browserOf(site, "asha");
  const amount = { entry: { classes: "pottery" }, field: "member", language: null, quantity: 2 };
  await expect(asha.start({ amount })).rejects.toMatchObject({ code: "not_found" });
  await site.during(publish({ ...entry, revision, languages: definition.languages }));
  await expect(asha.start({ amount })).rejects.toMatchObject({ code: "not_found" });
  await expect(asha.start({ amount: { ...amount, field: null } })).rejects.toMatchObject({
    code: "invalid",
  });
  await asha.buy({ opens: { classes: "pottery" } });
  const id = await asha.buy({ amount });
  expect(await asha.payment(id)).toMatchObject({ amount: money(2400) });
});

it("holds a place, sells it, and tells the site and the buyer once", async () => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  const { id, url } = await guest.start({ ...place, title: "A class", amount: 2500 });
  expect(new URL(url).origin).toBe("https://school.example");
  expect(await listOf(site, "bookings")).toEqual([]);

  expect((await guest.get(url)).text).toContain("£25.00");
  const back = await guest.payAt(url, { answers: { email } });
  expect(back.location).toBe(`/thanks?payment=${id}`);
  expect(await listOf(site, "bookings")).toMatchObject([{ day: "2027-04-01", paymentId: id }]);
  expect(await guest.payment(id)).toMatchObject({
    status: "paid",
    amount: money(2500),
    buyer: { email },
  });
  await site.advance(3 * day);
  expect(site.events).toMatchObject([
    {
      name: "payment.paid",
      event: { payment: { id }, created: { bookings: [{ paymentId: id }] } },
    },
  ]);
  expect(site.emails).toMatchObject([{ to: email, subject: "Your receipt: A class" }]);
  await booksAgree(site);
});

it("keeps one open payment for a purchase, and takes the new price", async () => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  const [first, second] = await Promise.all([
    guest.start({ ...place, email }),
    guest.start({ ...place, email }),
  ]);
  expect(second).toEqual(first);
  const old = await guest.agree(first.url);
  const checkout = guest.checkoutIn(old);
  expect(checkout).not.toBeNull();

  // The price goes up while the buyer is on the bank's page.
  expect(await guest.start({ ...place, email, amount: 1500 })).toEqual(first);
  expect(await site.bank.pay(checkout ?? "")).toBe(false);
  await guest.payAt(first.url);
  expect(await guest.payment(first.id)).toMatchObject({ status: "paid", amount: money(1500) });
  expect(await listOf(site, "bookings")).toHaveLength(1);
  await booksAgree(site);
});

it("doesn't take an amount that the page didn't show", async () => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  const { url } = await guest.start({ ...place, email });
  const page = await guest.get(url);
  expect(page.text).toContain("Pay £10.00");
  await guest.start({ ...place, email, amount: 9000 });
  const answer = await guest.press(url, page);
  expect(guest.checkoutIn(answer)).toBeNull();
  expect(answer.text).toContain("The numbers have changed");
  expect(answer.text).toContain("Pay £90.00");
  expect(await site.bank.checkouts()).toEqual([]);
  await guest.payAt(url, { page: answer });
  expect(await site.bank.payments()).toMatchObject([{ minorUnits: 9000, currency: "GBP" }]);
});

it("shows the original refund currency when a buyer pays an older checkout", async () => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  await site.bank.feel({ closes: false });
  const { id, url } = await guest.start({ ...place, email, amount: 1000, currency: "GBP" });
  const checkout = guest.checkoutIn(await guest.agree(url));
  assert.isNotNull(checkout);
  const changed = await guest.start({ ...place, email, amount: 150000, currency: "INR" });
  expect(changed.id).toBe(id);

  await site.bank.pay(checkout);
  await notify(site, { id: checkout });
  await site.settleDown();

  const { approvals, refunds } = await site.staff("money.payment", { id });
  expect(approvals).toMatchObject([{ id: expect.any(String), amount: money(1000, "GBP") }]);
  expect(refunds).toMatchObject([{ approval: approvals[0]?.id, amount: money(1000, "GBP") }]);
  const part = { approval: approvals[0]?.id, amount: money(1000, "GBP") };
  expect(site.events).toMatchObject([
    { name: "refund.approved", event: part },
    { name: "refund.succeeded", event: part },
  ]);
});

it("counts the payment as it was if the buyer was faster than the new price", async () => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  const { id, url } = await guest.start({ ...place, email });
  const checkout = guest.checkoutIn(await guest.agree(url)) ?? "";
  await site.bank.pay(checkout);
  const again = await guest.start({ ...place, email, amount: 1500 });
  expect(again).toEqual({ id, url: `https://school.example/thanks?payment=${id}` });
  await site.settleDown();
  expect(await guest.payment(id)).toMatchObject({ status: "paid", amount: money(1000) });
  await booksAgree(site);
});

it("gives a gift of the same amount a second time", async () => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  const first = await guest.buy({ title: "A gift", email });
  const second = await guest.buy({ title: "A gift", email });
  expect(second).not.toBe(first);
  expect(await site.bank.payments()).toHaveLength(2);
  await booksAgree(site);
});

async function ceramicsClass(places: number) {
  const site = await openSite({
    definition: {
      ...definition,
      collections: {
        bookings: {
          made: "records",
          fields: { student: { kind: "text" } },
          capacity: [{ max: places }],
        },
      },
    },
  });
  const book = async (student: string) => {
    const buyer = browserOf(site, student);
    const { id, url } = await buyer.start({
      title: "Ceramics",
      amount: 2500,
      creates: { bookings: [{ student }] },
    });
    return { buyer, student, id, url };
  };

  return { site, book };
}

it("gives the last ceramics place to just one of two students who book at once", async () => {
  const { site, book } = await ceramicsClass(1);
  const attempts = await Promise.allSettled([book("asha"), book("ben")]);
  expect(attempts.filter(({ status }) => status === "rejected")).toMatchObject([
    { reason: { code: "full" } },
  ]);
  const winner = attempts.find((attempt) => attempt.status === "fulfilled");
  assert.isDefined(winner);
  const { buyer, student, id, url } = winner.value;
  await buyer.payAt(url);
  expect(await buyer.payment(id)).toMatchObject({ status: "paid" });
  expect(await listOf(site, "bookings")).toMatchObject([{ student, paymentId: id }]);
});

it("refunds a late payment once when other students hold both places", async () => {
  const { site, book } = await ceramicsClass(2);
  await site.bank.feel({ closes: false });
  const ann = await book("ann");
  const checkout = ann.buyer.checkoutIn(await ann.buyer.agree(ann.url));
  assert.isNotNull(checkout);
  await site.advance(day / 2);
  const ben = await book("ben");
  const cam = await book("cam");

  expect(await site.bank.pay(checkout)).toBe(true);
  await notify(site, { id: checkout });
  await notify(site, { id: checkout });
  await site.settleDown();
  expect(await ann.buyer.payment(ann.id)).toMatchObject({
    status: "refunded",
    refunded: money(2500),
  });
  expect(await site.bank.refunds()).toMatchObject([
    { minorUnits: 2500, currency: "GBP", fails: false },
  ]);

  const [sent] = await site.bank.refunds();
  assert(sent);
  const { approvals, refunds, transfers, attempts } = await site.staff("money.payment", {
    id: ann.id,
  });
  expect(approvals).toMatchObject([{ id: expect.any(String), amount: money(2500) }]);
  expect(refunds).toMatchObject([{ approval: approvals[0]?.id }]);
  expect(transfers).toEqual([
    {
      reference: sent.id,
      approval: approvals[0]?.id,
      refund: refunds[0]?.id,
      payment: ann.id,
      source: ann.id,
      attempt: attempts[0]?.id,
      amount: money(2500),
      at: sent.at,
    },
  ]);

  await ben.buyer.payAt(ben.url);
  await cam.buyer.payAt(cam.url);
  const bookings = await listOf(site, "bookings");
  expect(bookings).toHaveLength(2);
  expect(bookings).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ student: "ben", paymentId: ben.id }),
      expect.objectContaining({ student: "cam", paymentId: cam.id }),
    ]),
  );
});

it("sends the money back when it comes after the place is gone", async () => {
  const site = await openSite();
  const late = browserOf(site, null, "late");
  const { id, url } = await late.start({ ...place, email });
  await site.bank.feel({ closes: false });
  const checkout = late.checkoutIn(await late.agree(url)) ?? "";
  // The hold runs out, and two others take both places.
  await site.advance(day / 2);
  for (const name of ["b", "c"]) await browserOf(site, null, name).buy({ ...place, email });
  await site.bank.pay(checkout);
  const back = await late.get(`${new URL(url).pathname}/back`);
  expect(back.location).toBe("/shop");
  await site.advance(day);
  expect(await late.payment(id)).toMatchObject({ status: "refunded", refunded: money(1000) });
  expect(await listOf(site, "bookings")).toHaveLength(2);
  expect(site.events.filter(({ event }) => JSON.stringify(event).includes(id))).toMatchObject([
    { name: "refund.approved", event: { payment: { id }, removed: {} } },
    { name: "refund.succeeded", event: { payment: { id }, amount: money(1000) } },
  ]);
  expect(site.emails.at(-1)).toMatchObject({ subject: "Your money goes back: A sale" });
  expect(await site.bank.refunds()).toMatchObject([{ minorUnits: 1000 }]);
  await booksAgree(site);
});

it("keeps the place while a bank takes days, and frees it if the bank says no", async () => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  const { id, url } = await guest.start({ ...place, email });
  const back = await guest.payAt(url, { days: 3, bounces: true });
  expect(back.location).toBe(`/thanks?payment=${id}`);
  expect(await guest.payment(id)).toMatchObject({ status: "processing" });
  await site.advance(2 * day);
  expect(
    await site.data("data.left", { collection: "bookings", place: { day: "2027-04-01" } }),
  ).toBe(1);
  await site.advance(2 * day);
  expect(await guest.payment(id)).toMatchObject({ status: "failed" });
  expect(
    await site.data("data.left", { collection: "bookings", place: { day: "2027-04-01" } }),
  ).toBe(2);
  expect(site.events).toEqual([]);
  expect(site.emails).toMatchObject([{ subject: "Your payment didn't work: A sale" }]);
  await booksAgree(site);
});

it("saves what costs nothing at once, and sells nothing that somebody owns", async () => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  await expect(guest.start({ ...place, amount: 0 })).rejects.toMatchObject({ code: "invalid" });
  const free = await guest.start({ ...place, amount: 0, email });
  expect(free.url).toBe(`https://school.example/thanks?payment=${free.id}`);
  expect(await listOf(site, "bookings")).toHaveLength(1);

  const asha = browserOf(site, "asha");
  await expect(guest.start({ opens: { courses: "ragas" } })).rejects.toMatchObject({
    code: "signed_out",
  });
  await asha.buy({ opens: { courses: "ragas" } });
  expect(await site.has("asha", "courses", "ragas")).toBe(true);
  expect((await asha.start({ opens: { courses: "ragas" } })).url).toContain("/thanks");
  expect((await asha.start({ opens: { courses: ["ragas", "talas"] } })).url).toContain("/pay/");
  await booksAgree(site);
});

it("opens only one bill when a stay's deposit and balance start together in different currencies", async () => {
  const site = await openSite();
  const record = { stays: await createRecord(site, "stays", { name: "Asha" }) };
  const { start } = business(site);
  const attempts = await Promise.allSettled([
    start({ for: record, once: "deposit", title: "Deposit", amount: 5000, currency: "GBP" }),
    start({ for: record, once: "balance", title: "Balance", amount: 900_000, currency: "INR" }),
  ]);
  expect(attempts.filter(({ status }) => status === "rejected")).toMatchObject([
    { reason: { code: "invalid" } },
  ]);
  const winner = attempts.find((attempt) => attempt.status === "fulfilled");
  assert.isDefined(winner);
  const { url } = winner.value;
  const amount = attempts[0].status === "fulfilled" ? money(5000) : money(900_000, "INR");
  expect(await site.call("payments.bills", { record })).toMatchObject([{ url, amount }]);
  await browserOf(site, "asha").payAt(url);
  expect(await site.call("payments.list", { record })).toMatchObject([{ status: "paid", amount }]);
});

it("keeps the deposit in pounds if the balance opens while the bank closes the old checkout", async () => {
  const site: TestSite = await openSite({
    bankIs: (bank) => ({
      close: (checkout) => Effect.tap(bank.close(checkout), () => Effect.promise(openBalance)),
    }),
  });
  const record = { stays: await createRecord(site, "stays", { name: "Asha" }) };
  const { start } = business(site);
  const openBalance = () => start({ for: record, once: "balance", title: "Balance", amount: 9000 });
  const deposit = { for: record, once: "deposit", title: "Deposit", amount: 5000, email };
  const first = await start(deposit);
  const asha = browserOf(site, "asha");
  assert.isNotNull(asha.checkoutIn(await asha.agree(first.url)));

  await expect(start({ ...deposit, currency: "INR" })).rejects.toMatchObject({ code: "invalid" });
  expect(await site.call("payments.bills", { record })).toEqual(
    expect.arrayContaining([
      { title: "Deposit", amount: money(5000), url: first.url },
      expect.objectContaining({ title: "Balance", amount: money(9000) }),
    ]),
  );
});

it("ignores a replaced bill and other stays when choosing the balance currency", async () => {
  const site = await openSite();
  const record = { stays: await createRecord(site, "stays", { name: "Asha" }) };
  const other = { stays: await createRecord(site, "stays", { name: "Chloe" }) };
  const { start } = business(site);
  const deposit = { once: "deposit", title: "Deposit", amount: 5000, email };
  await start({ ...deposit, for: other });
  await start({ ...deposit, for: record });
  await start({ ...deposit, for: record, email: "ben@home.example", currency: "INR" });
  const balance = await start({ for: record, once: "balance", amount: 9000, currency: "INR" });
  expect(await site.call("payments.bills", { record })).toContainEqual(
    expect.objectContaining({ url: balance.url, amount: money(9000, "INR") }),
  );
});

it("has one address for a bill, for as long as its record is there", async () => {
  const site = await openSite();
  const stay = await createRecord(site, "stays", { name: "Asha" });
  const bill = { for: { stays: stay }, once: "rest", title: "The rest" };
  const staff = (amount: number, to?: string) =>
    site.call("payments.start", {
      ...bill,
      amount: money(amount),
      returnTo: "/stay",
      cameFrom: "/",
      buyer: { name: null, email: to ?? null, place: null },
      taxCode: null,
      times: null,
      metadata: {},
      creates: null,
      opens: null,
      until: null,
      every: null,
      first: null,
    });
  const first = await staff(5000, email);
  expect(await staff(4000)).toEqual(first);
  expect(await site.call("payments.bills", { record: { stays: stay } })).toEqual([
    { title: "The rest", amount: money(4000), url: first.url },
  ]);
  // Another buyer gets another address, and the old one closes.
  const second = await staff(4000, "ben@home.example");
  expect(second.url).not.toBe(first.url);
  const guest = browserOf(site, null, "guest-1");
  expect((await guest.get(first.url)).text).toContain("This payment was cancelled");

  await guest.payAt(second.url);
  expect((await staff(4000)).url).toContain("/stay?payment=");
  expect((await guest.get(second.url)).location).toContain("/stay?payment=");
  await expect(
    staff(100).then(() => guest.start({ ...bill, once: "x", currency: "INR" })),
  ).rejects.toMatchObject({
    code: "invalid",
  });
  // When all of the money went back, the name is free again.
  await site.call("payments.refund", {
    payment: second.id,
    record: null,
    amount: null,
    keep: true,
    once: null,
  });
  expect((await staff(3000)).url).toContain("/pakshi/pay/");
  await site.settleDown();
  await booksAgree(site);
});

it("closes a bill with its record, and money on its way goes back", async () => {
  const site = await openSite();
  const stay = await createRecord(site, "stays", { name: "Asha" });
  const guest = browserOf(site, null, "guest-1");
  const open = await guest.start({ for: { stays: stay }, once: "rest", email });
  const slow = await guest.start({ for: { stays: stay }, once: "deposit", email });
  await guest.payAt(slow.url, { days: 2 });
  const checkout = guest.checkoutIn(await guest.agree(open.url)) ?? "";
  await site.data("data.write", {
    changes: [{ change: "delete", collection: "stays", id: stay, if: null }],
  });
  expect((await guest.get(open.url)).text).toContain("This payment was cancelled");
  await site.settleDown();
  expect(await site.bank.pay(checkout)).toBe(false);
  await site.advance(3 * day);
  expect(await site.bank.refunds()).toMatchObject([{ minorUnits: 1000 }]);
  expect(site.events).toMatchObject([
    { name: "refund.approved", event: { payment: { id: slow.id }, removed: {} } },
    { name: "refund.succeeded", event: { payment: { id: slow.id }, amount: money(1000) } },
  ]);
  await booksAgree(site);
});

it("only sells for the owner of a record, and says nobody else's name on its page", async () => {
  const site = await openSite();
  const horse = await createRecord(site, "horses", { name: "Misty", accountId: "asha" });
  const livery = { for: { horses: horse }, every: "month" } as const;
  await expect(browserOf(site, "ben").start(livery)).rejects.toMatchObject({ code: "not_found" });
  await expect(browserOf(site, null, "g").start(livery)).rejects.toMatchObject({
    code: "signed_out",
  });
  const { url } = await browserOf(site, "asha").start(livery);
  // Whoever has the link may pay a month for her.
  const { text } = await browserOf(site, "ben").get(url);
  expect(text).toContain("This pays one month. Your card isn't kept");
  expect(text.toLowerCase()).not.toContain("asha");
});

it("lets the buyer retry when the bank was offline before checkout", async () => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  const { id, url } = await guest.start({ ...place, email });
  await site.bank.feel({ answers: false });
  expect((await guest.agree(url)).text).toContain("can't be reached at the moment");
  await site.bank.feel({ answers: true });
  await guest.payAt(url);
  expect(await guest.payment(id)).toMatchObject({ status: "paid" });
  expect(await site.bank.payments()).toHaveLength(1);
  await booksAgree(site);
});

it("collects a bill once when the bank takes payment but the reply is lost", async () => {
  const site = await openSite();
  const buyer = browserOf(site, "asha");
  const horse = await createRecord(site, "horses", { name: "Misty", accountId: "asha" });
  const bill = { for: { horses: horse }, once: "feed", title: "Feed", amount: 4735 };
  const { id, url } = await buyer.start(bill);
  const checkout = buyer.checkoutIn(await buyer.agree(url));
  assert.isNotNull(checkout);
  await site.bank.pay(checkout);
  const captured = await site.bank.payments();
  expect(captured).toMatchObject([{ minorUnits: 4735, currency: "GBP" }]);

  await site.bank.feel({ answers: false });
  await buyer.get(`${new URL(url).pathname}/back`);
  await site.settleDown();
  expect(await buyer.payment(id)).toMatchObject({ paidAt: null });
  expect(site.events).toEqual([]);
  expect(site.emails).toEqual([]);

  await site.bank.feel({ answers: true });
  // The page asks the bank before it offers to pay, and there is nothing left to pay.
  const retry = await buyer.get((await buyer.start(bill)).url);
  expect(retry.location).toMatch(/^\/thanks/u);
  expect(await notify(site, { id: checkout })).toBe(200);
  await site.settleDown();
  expect(await notify(site, { id: checkout })).toBe(200);
  await site.advance(day);

  expect(await site.bank.payments()).toEqual(captured);
  expect(await buyer.payment(id)).toMatchObject({ status: "paid", amount: money(4735) });
  expect(site.emails).toMatchObject([
    {
      to: email,
      subject: expect.stringContaining("receipt"),
      text: expect.stringContaining("£47.35"),
    },
  ]);
  expect(site.events).toMatchObject([{ name: "payment.paid", event: { payment: { id } } }]);
});

it("gives back a second payment for the same thing", async () => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  const { id, url } = await guest.start({ ...place, email });
  // A bank that can't close its page: the buyer pays there, and on the new page too.
  await site.bank.feel({ closes: false });
  const first = guest.checkoutIn(await guest.agree(url)) ?? "";
  await site.advance(10 * 60_000);
  await guest.start({ ...place, email, title: "Another title" });
  await guest.payAt(url);
  await site.bank.pay(first);
  await site.advance(day);
  expect(await guest.payment(id)).toMatchObject({ status: "paid", refunded: null });
  expect(await site.bank.payments()).toHaveLength(2);
  expect(await site.bank.refunds()).toHaveLength(1);
  expect(await listOf(site, "bookings")).toHaveLength(1);
  await booksAgree(site);
});

it("tells the site and the extension about the same sale, keeping its records with the extension", async () => {
  const site = await openSite({
    definition: {
      ...definition,
      collections: {
        ...definition.collections,
        "seats/tickets": { made: "records", fields: { name: { kind: "text" } } },
      },
      handlers: {
        ...definition.handlers,
        events: [
          ...definition.handlers.events,
          { event: "seats/payment.paid", name: "Hear it" },
          { event: "seats/refund.approved", name: "Hear it" },
          { event: "seats/refund.succeeded", name: "Hear it" },
        ],
      },
    },
  });
  const asha = browserOf(site, "asha");
  const { id, url } = await startAs(
    site,
    asha.visitor,
    "seats",
  )({
    creates: { "seats/tickets": [{ name: "Asha" }] },
  });
  await asha.payAt(url);
  const payment = { id, source: "extension:seats", amount: money(1000) };
  expect(site.events.map(({ name }) => name).toSorted()).toEqual([
    "payment.paid",
    "seats/payment.paid",
  ]);
  expect(site.events.find(({ name }) => name === "payment.paid")?.event["created"]).toEqual({});
  expect(
    site.events.find(({ name }) => name === "seats/payment.paid")?.event["created"],
  ).toMatchObject({
    "seats/tickets": [{ name: "Asha" }],
  });
  for (const { event } of site.events) expect(event["payment"]).toMatchObject(payment);
  await site.call(
    "payments.refund",
    { payment: id, record: null, amount: null, keep: null, once: null },
    { extension: "seats" },
  );
  await site.settleDown();
  const refunds = site.events.filter(({ name }) => name.includes("refund."));
  expect(refunds.map(({ name }) => name).toSorted()).toEqual([
    "refund.approved",
    "refund.succeeded",
    "seats/refund.approved",
    "seats/refund.succeeded",
  ]);
  for (const { event } of refunds) expect(event).toMatchObject({ payment, amount: money(1000) });
  expect(refunds.find(({ name }) => name === "refund.approved")?.event["removed"]).toEqual({});
});

it("reads notices from the provider, and nothing from anybody else", async () => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  const { id, url } = await guest.start({ ...place, email });
  const checkout = guest.checkoutIn(await guest.agree(url)) ?? "";
  await site.bank.pay(checkout);
  const notice = { id: checkout };
  expect(await notify(site, notice, { signedWith: "guessed" })).toBe(400);
  expect(await notify(site, notice, { provider: "stripe" })).toBe(404);
  await site.settleDown();
  expect(await guest.payment(id)).toMatchObject({ status: "unpaid" });
  for (let time = 0; time < 3; time += 1) expect(await notify(site, notice)).toBe(200);
  await site.settleDown();
  expect(await guest.payment(id)).toMatchObject({ status: "paid" });
  expect(site.events).toHaveLength(1);
});

it.each([
  ["fr", "Payer 25,00", "à partir du 10 avril 2027"],
  ["mfe", "Pey 25,00", "apartir 10 avril 2027"],
])("writes the page in the visitor's language, as in %s", async (language, pays, from) => {
  const languages = ["en-GB", "fr", "mfe"] as const;
  const site = await openSite({ definition: { ...definition, languages } });
  const guest = browserOf(site, null, "guest-1");
  const { url } = await guest.start({ title: "Club", every: "month", email, amount: 2500 });
  const response = await site.fetchPage(
    new Request(url, { headers: { "Accept-Language": language } }),
    { visitor: guest.visitor },
  );
  const page = await response.text();
  expect(page).toContain(pays);
  expect(page).toContain(from);
});

it("speaks the language of whoever reads it, for a payment, a bill and a subscription", async () => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  // Her account says French.
  const chloe = browserOf(site, "chloe");
  const { start } = business(site);
  const languageAt = async (url: string, browser = "en-GB") => {
    const headers = { "Accept-Language": browser };
    const page = await site.fetchPage(
      new Request(new URL(url, "https://school.example"), { headers }),
      {
        visitor: guest.visitor,
      },
    );
    return /<html lang="([^"]+)"/u.exec(await page.text())?.[1];
  };
  const toChloe = { email: "chloe@home.example", amount: 3000 };
  const toRavi = { email: "ravi@home.example", amount: 3000 };

  // What the code says comes first.
  const said = await start({ ...toChloe, title: "Said", language: "en-GB" });
  expect(await languageAt(said.url, "fr")).toBe("en-GB");
  // Then the page that the buyer is on, whatever their account says or they read before.
  const own = await chloe.start({ title: "Own", amount: 3000, cameFrom: "/en-GB/lessons" });
  expect(await languageAt(own.url, "fr")).toBe("en-GB");
  const lesson = { title: "Lesson", email, amount: 2500 };
  const first = await guest.start({ ...lesson, cameFrom: "/en-GB/lessons" });
  const second = await guest.start({ ...lesson, cameFrom: "/fr/lessons" });
  expect(second.id).toBe(first.id);
  expect(await languageAt(second.url)).toBe("fr");
  // Then what the payment has already, if the page has no language in its address.
  await guest.start({ ...lesson, cameFrom: "/lessons" });
  expect(await languageAt(second.url)).toBe("fr");
  // Then the account, for the buyer on such a page, for a link and for a bill of staff.
  const other = await chloe.start({ title: "Other", amount: 3000, cameFrom: "/lessons" });
  expect(await languageAt(other.url)).toBe("fr");
  expect(await languageAt((await start({ ...toChloe, title: "Sent" })).url)).toBe("fr");
  const ask = (once: string, to: string) =>
    site.staff("money.ask", {
      title: "Piano",
      amount: money(4000),
      buyer: { name: null, email: to },
      language: null,
      due: null,
      sends: false,
      once,
    });
  expect(await languageAt((await ask("one", toChloe.email)).url)).toBe("fr");
  // Then the browser. The page of a teacher who presses a button says nothing about the buyer.
  const sent = await start({ ...toRavi, title: "Sent", cameFrom: "/fr/teachers" });
  const bill = await ask("two", toRavi.email);
  for (const { url } of [sent, bill]) {
    expect(await languageAt(url)).toBe("en-GB");
    expect(await languageAt(url, "fr")).toBe("fr");
  }

  const club = { title: "Club", every: "month", email, amount: 1000 } as const;
  const plan = await guest.start({ ...club, cameFrom: "/fr/club" });
  await guest.payAt(plan.url);
  const [membership] = await guest.plans();
  assert.isDefined(membership);
  expect(await languageAt(membership.manageUrl)).toBe("fr");
});

it("speaks no language that the site has given up", async () => {
  const site = await openSite({ definition: { ...definition, languages: ["en-GB"] } });
  const { url } = await browserOf(site, "chloe").start({ title: "Own", amount: 3000 });
  const headers = { "Accept-Language": "fr" };
  const page = await site.fetchPage(new Request(url, { headers }), { visitor: null });
  expect(await page.text()).toContain('<html lang="en-GB"');
});

it("never lets a buyer's own hold stand in their way", async () => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  const locker = (amount: number) => ({
    title: `A locker for ${amount}`,
    creates: { lockers: [{ number: 4 }] },
    opens: null,
    every: amount === 500 ? ("month" as const) : null,
    amount,
    email,
  });
  const first = await guest.start(locker(500));
  await expect(browserOf(site, null, "other").start(locker(900))).rejects.toMatchObject({
    code: "duplicate",
  });
  // The same locker once instead of every month is another purchase, for the same place.
  const second = await guest.start(locker(900));
  expect(second.id).not.toBe(first.id);
  expect((await guest.get(first.url)).text).toContain("This payment was cancelled");
  await guest.payAt(second.url);
  expect(await listOf(site, "lockers")).toHaveLength(1);
  await booksAgree(site);
});

it("says so when the place was sold before the buyer confirmed", async () => {
  const site = await openSite();
  const slow = browserOf(site, null, "slow");
  const { url } = await slow.start({ ...place, email });
  await site.advance(day / 2);
  for (const name of ["b", "c"]) await browserOf(site, null, name).buy({ ...place, email });
  const answer = await slow.agree(url);
  expect(slow.checkoutIn(answer)).toBeNull();
  expect(answer.text).toContain("Somebody else was faster");
  expect(await site.bank.payments()).toHaveLength(2);
});

it("belongs to whoever pays, and only from then on", async () => {
  const site = await openSite();
  const { id, url } = await browserOf(site, null, "guest-1").start({ title: "A gift" });
  // Ben looks at the link and goes away. Asha pays.
  const ben = browserOf(site, "ben");
  await ben.get(url);
  expect(await ben.payment(id)).toBeNull();
  const asha = browserOf(site, "asha");
  expect(await asha.payment(id)).toBeNull();
  await asha.payAt(url);
  expect(await ben.payment(id)).toBeNull();
  expect(await asha.payment(id)).toMatchObject({ accountId: "asha", buyer: { email } });
});

it("refuses a charge below the provider minimum", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await expect(asha.start({ title: "Too small", amount: 20 })).rejects.toMatchObject({
    code: "invalid",
  });
});

it("gives back money for the old price, and for paying the same page twice", async () => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  await site.bank.feel({ closes: false });
  const { id, url } = await guest.start({ ...place, email });
  const old = guest.checkoutIn(await guest.agree(url)) ?? "";
  await guest.start({ ...place, email, amount: 1500 });
  await site.bank.pay(old);
  await site.advance(20 * 60_000);
  expect(await guest.payment(id)).toMatchObject({ status: "unpaid", amount: money(1500) });
  expect(await site.bank.refunds()).toMatchObject([{ minorUnits: 1000 }]);

  // The page of the bank ran out, and it still takes money for a day.
  const first = guest.checkoutIn(await guest.agree(url)) ?? "";
  await site.advance(40 * 60_000);
  await guest.payAt(url);
  await site.bank.pay(first);
  await site.advance(day);
  expect(await guest.payment(id)).toMatchObject({ status: "paid", refunded: null });
  expect((await site.bank.refunds()).map(({ minorUnits }) => minorUnits)).toEqual([1000, 1500]);
  await booksAgree(site);
});

it("keeps a payment that arrived when an older answer of the bank comes late", async () => {
  const answers = Promise.withResolvers<void>();
  const waiting = Promise.withResolvers<void>();
  let isSlow = false;
  const site = await openSite({
    bankIs: (real) => ({
      look: (checkout) =>
        Effect.tap(real.look(checkout), () => {
          if (!isSlow) return Effect.void;
          isSlow = false;
          waiting.resolve();
          return Effect.promise(() => answers.promise);
        }),
    }),
  });
  const guest = browserOf(site, null, "guest-1");
  const { id, url } = await guest.start({ title: "A gift", email });
  await site.bank.pay(guest.checkoutIn(await guest.agree(url)) ?? "", { days: 2 });
  const back = `${new URL(url).pathname}/back`;

  isSlow = true;
  const late = guest.get(back);
  try {
    await waiting.promise;
    site.sleepUntil(site.now() + 3 * day);
    await guest.get(back);
    expect(await guest.payment(id)).toMatchObject({ status: "paid" });
  } finally {
    answers.resolve();
    await late;
  }
  await site.advance(day);
  expect(await guest.payment(id)).toMatchObject({ status: "paid" });
  expect(site.events).toHaveLength(1);
  await booksAgree(site);
});

it("tells the site once when a job runs twice", async () => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  const { url } = await guest.start({ title: "A gift", email });
  await site.bank.pay(guest.checkoutIn(await guest.agree(url)) ?? "");
  await guest.get(`${new URL(url).pathname}/back`);
  const news = site.queue.find(({ name }) => name === "payments.send_news");
  assert.isDefined(news);
  await Promise.all([site.deliver(news), site.deliver(news)]);
  await site.settleDown();
  expect(site.events).toHaveLength(1);
  expect(site.emails).toHaveLength(1);
});

it("finishes a sale on the old merchant account once its keys are back", async () => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  const { id, url } = await guest.start({ ...place, email });
  const checkout = guest.checkoutIn(await guest.agree(url)) ?? "";
  site.useAccount("second");
  await site.bank.pay(checkout);
  await site.advance(20 * 60_000);
  expect(await guest.payment(id)).toMatchObject({ status: "unpaid" });
  expect(await site.staff("money.alerts", {})).toMatchObject([
    { payment: id, words: expect.stringContaining("Set the old keys again") },
  ]);
  // Nobody can pay a second time while the first one isn't known.
  expect(guest.checkoutIn(await guest.agree(url))).toBeNull();
  site.useAccount("first");
  await site.advance(day);
  expect(await guest.payment(id)).toMatchObject({ status: "paid" });
  expect(await site.bank.payments()).toHaveLength(1);
  expect(await listOf(site, "bookings")).toHaveLength(1);
  await booksAgree(site);
});

it("looks again when the bank reports money for a page that Pakshi had given up", async () => {
  // Like mIPS, which can't close a page and can't say what was paid.
  const site = await openSite({ bankIs: { history: null } });
  await site.bank.feel({ closes: false });
  const guest = browserOf(site, null, "guest-1");
  const { id, url } = await guest.start({ title: "A gift", email });
  const checkout = guest.checkoutIn(await guest.agree(url)) ?? "";
  await site.advance(3 * day);
  await site.bank.pay(checkout);
  expect(await notify(site, { id: checkout })).toBe(200);
  await site.settleDown();
  expect(await guest.payment(id)).toMatchObject({ status: "paid" });
  await booksAgree(site);
});

it("keeps the first receipt when the bank corrects the debit on the same reference", async () => {
  let corrected = false;
  const site = await openSite({
    bankIs: (bank) => ({
      look: (checkout) =>
        Effect.map(bank.look(checkout), (answer) =>
          answer?.state === "paid" && !corrected
            ? { ...answer, amount: { minorUnits: 500, currency: "GBP" } }
            : answer,
        ),
    }),
  });
  const guest = browserOf(site, null, "guest-1");
  const { id, url } = await guest.start({ title: "A gift", amount: 1500, email });
  const checkout = guest.checkoutIn(await guest.agree(url));
  assert.isNotNull(checkout);
  await site.bank.pay(checkout);
  await site.staff("money.look_again", { payment: id });
  expect(await site.staff("money.alerts", {})).toHaveLength(1);

  corrected = true;
  await site.staff("money.look_again", { payment: id });
  await notify(site, { id: checkout });
  await site.settleDown();
  expect(await site.staff("money.payment", { id })).toMatchObject({
    standing: "paid",
    retained: money(1500),
    alerts: [],
    attempts: [
      { receipts: [{ account: "first", reference: `checkout/${checkout}`, amount: money(500) }] },
    ],
  });
  expect(site.events).toHaveLength(1);
});

it("lets a buyer pay again once staff have given a wrong amount back", async () => {
  const has = { minorUnits: 500, currency: "GBP" };
  const site = await openSite({
    bankIs: (bank) => ({ open: (asked) => bank.open({ ...asked, amount: has }) }),
  });
  const guest = browserOf(site, null, "guest-1");
  const { id, url } = await guest.start({ title: "A gift", currency: "INR", email });
  const checkout = guest.checkoutIn(await guest.agree(url));
  assert.isNotNull(checkout);
  const paidAt = site.now();
  await site.bank.pay(checkout);
  await guest.get(`${new URL(url).pathname}/back`);
  expect(await guest.payment(id)).toMatchObject({ status: "unpaid" });
  expect(await site.staff("money.alerts", {})).toMatchObject([
    { payment: id, words: expect.stringContaining("Give the £5.00 back at Pretend") },
  ]);

  await site.bank.takeBack(`checkout/${checkout}`, "refund", 500, "INR");
  await site.advance(day);
  expect(guest.checkoutIn(await guest.agree(url))).toBeNull();

  const [mistake] = await site.bank.refunds();
  assert.isDefined(mistake);
  await site.bank.returnRefund(mistake.id);
  await site.bank.takeBack(`checkout/${checkout}`, "refund", 500);
  await site.advance(day);
  expect(await site.staff("money.alerts", {})).toEqual([]);
  expect(await site.staff("money.payment", { id })).toMatchObject({
    attempts: [
      {
        state: "failed",
        receipts: [{ reference: `checkout/${checkout}`, amount: money(500), paidAt }],
      },
    ],
  });
  const another = guest.checkoutIn(await guest.agree(url));
  expect(another).not.toBeNull();
  expect(another).not.toBe(checkout);
});

it("opens only so many messages that anybody could have sent", async () => {
  // Like mIPS, which signs nothing and has to be asked about each message.
  const site = await openSite({ bankIs: { asksToReadNotices: true } });
  const answers: number[] = [];
  for (let sent = 0; sent < 61; sent += 1)
    answers.push(await notify(site, { id: "x" }, { signedWith: "guessed" }));
  expect(answers.slice(-2)).toEqual([400, 429]);
});
