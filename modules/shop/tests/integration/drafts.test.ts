import { expect, it } from "vitest";

import {
  addCode,
  addDeliveries,
  addProduct,
  allowCash,
  aWhile,
  browserOf,
  stockOf,
} from "../buyer.ts";
import { mira, openShop, pounds } from "../site.ts";

async function outfit() {
  const shop = await openShop();
  await addDeliveries(shop);
  const shirts = await addProduct(shop, { title: "Oxford shirt", sizes: { M: [3000, 3] } });
  const coats = await addProduct(shop, { title: "Coat", sizes: { M: [5600, 1] } });
  const shirt = shirts.ids["M"] ?? "";
  const coat = coats.ids["M"] ?? "";
  const id = crypto.randomUUID();
  const input = {
    id,
    revision: 0,
    market: "default",
    language: "en-GB",
    accountId: "sophie",
    name: "Sophie Bell",
    email: "sophie@home.example",
    phone: null,
    address: {
      line1: "1 Mill Street",
      line2: "",
      city: "Leeds",
      region: "",
      country: "GB",
      postcode: "ls11aa",
    },
    code: null,
    delivery: "post",
    payBy: "online",
    deposit: null,
    items: [
      { variant: shirt, quantity: 2 },
      { variant: coat, quantity: 1 },
    ],
  } as const;
  return {
    shop,
    id,
    input,
    shirt,
    coat,
    coats,
    inventory: async () => (await stockOf(shop, shirts.id))(shirt),
  };
}

it("requires fresh approval of a £4 increase and sends just one link at the accepted price", async () => {
  const { shop, input, id, coats, inventory, shirt } = await outfit();
  const buyer = browserOf(shop, "browser", "sophie");
  await buyer.add(shirt);
  const { revision } = await shop.staff("orders.save_draft", input);
  const key = { id, revision };
  const before = await shop.staff("orders.review_draft", key);
  expect(before).toMatchObject({ changed: false, saved: { total: pounds(11600) } });
  await coats.changePrices({ M: 6000 });
  await expect(
    shop.staff("orders.submit_draft", { ...key, confirmation: before.confirmation }),
  ).rejects.toMatchObject({ code: "condition" });
  expect(shop.emails).toEqual([]);
  const review = await shop.staff("orders.review_draft", key);
  expect(review).toMatchObject({
    changed: true,
    saved: { total: pounds(11600), lines: [{}, { price: pounds(5600) }] },
    current: {
      lines: [
        { title: "Oxford shirt", total: pounds(6000) },
        { title: "Coat", price: pounds(6000) },
      ],
      total: pounds(12000),
      tax: pounds(2000),
      dueNow: pounds(12000),
      dueLater: pounds(0),
    },
  });
  const send = { ...key, confirmation: review.confirmation };
  const submitted = await shop.staff("orders.submit_draft", send);
  await shop.settle();
  expect(submitted).toMatchObject({ state: "submitted", url: expect.any(String) });
  expect(await shop.staff("orders.submit_draft", send)).toMatchObject({
    payment: submitted.payment,
    url: submitted.url,
  });
  await shop.settle();
  expect(shop.emails).toMatchObject([
    { to: "sophie@home.example", text: expect.stringContaining(submitted.url ?? "") },
  ]);
  expect(await inventory()).toMatchObject({ held: 2, toSend: 0 });
  await shop.staff("taxes.save_rate", {
    country: "GB",
    region: "",
    kind: null,
    from: "2027-01-01",
    parts: [{ name: "VAT", percent: 5 }],
    cheaper: null,
  });
  await coats.changePrices({ M: 7000 });
  const { bank } = await buyer.agree(submitted.url ?? "");
  await shop.pay(bank ?? "");
  await buyer.comeBack(submitted.url ?? "");
  expect(await buyer.orders()).toMatchObject([{ id, total: pounds(12000), accountId: "sophie" }]);
  const quote = await shop.staff("pricing.quote", { order: id });
  expect(await shop.staff("taxes.of_order", { order: id })).toMatchObject({
    calculation: quote?.id,
    payBy: "online",
    lines: [{ quantity: 2 }, { price: 6000, taxes: [{ amount: 1000 }] }, { kind: "delivery" }],
  });
  expect(quote).toMatchObject({
    total: pounds(12000),
    lines: [{ quantity: 2 }, { price: pounds(6000) }],
  });
  expect(await inventory()).toEqual({ stock: 1, held: 0, toSend: 2 });
  expect(await buyer.cart()).toMatchObject({ count: 1 });
});

it("requires a fresh cash draft review when a new delivery rate leaves the amounts unchanged", async () => {
  const { shop, input, id, inventory } = await outfit();
  await allowCash(shop, { fee: 200 });
  const { revision } = await shop.staff("orders.save_draft", { ...input, payBy: "cash" });
  const key = { id, revision };
  const review = await shop.staff("orders.review_draft", key);
  await shop.staff("taxes.save_rate", {
    country: "GB",
    region: "",
    kind: "delivery",
    from: "2027-01-01",
    parts: [{ name: "VAT", percent: 20 }],
    cheaper: null,
  });
  await expect(
    shop.staff("orders.submit_draft", { ...key, confirmation: review.confirmation }),
  ).rejects.toMatchObject({ code: "condition" });
  expect(await inventory()).toMatchObject({ held: 2, toSend: 0 });
  expect(await shop.staff("orders.draft", { id })).toMatchObject({ state: "held", payment: null });
  const fresh = await shop.staff("orders.review_draft", key);
  expect(fresh).toMatchObject({ changed: true, current: review.current });
  await shop.staff("orders.submit_draft", { ...key, confirmation: fresh.confirmation });
  expect(await inventory()).toMatchObject({ held: 0, toSend: 2 });
});

it("keeps the winning edit and its hold when a colleague saves or submits an older revision", async () => {
  const { shop, input, id, inventory, shirt } = await outfit();
  const { revision } = await shop.staff("orders.save_draft", input);
  const key = { id, revision };
  const { confirmation } = await shop.staff("orders.review_draft", key);
  const edited = await shop.staff("orders.save_draft", {
    ...input,
    revision,
    items: [{ variant: shirt, quantity: 1 }],
  });
  await expect(shop.staff("orders.save_draft", { ...input, revision })).rejects.toMatchObject({
    code: "condition",
  });
  await expect(shop.staff("orders.submit_draft", { ...key, confirmation })).rejects.toMatchObject({
    code: "condition",
  });
  await expect(shop.staff("orders.cancel_draft", key)).rejects.toMatchObject({ code: "condition" });
  expect(await shop.staff("orders.draft", { id })).toEqual(edited);
  expect(await inventory()).toMatchObject({ held: 1 });
  await shop.staff("orders.cancel_draft", { id, revision: edited.revision });
  expect(await inventory()).toMatchObject({ held: 0 });
  expect(await shop.staff("orders.draft", { id })).toMatchObject({ state: "cancelled" });
  expect(await browserOf(shop, "other", "sophie").orders()).toEqual([]);
});

it("releases an expired hold and refuses to promise the same coat twice", async () => {
  const { shop, input, id, inventory } = await outfit();
  await addCode(shop, { code: "FIRST", takes: { percent: 10 }, most: 1 });
  const { revision } = await shop.staff("orders.save_draft", { ...input, code: "first" });
  const { confirmation } = await shop.staff("orders.review_draft", { id, revision });
  const other = { ...input, id: crypto.randomUUID(), code: "FIRST" };
  await expect(shop.staff("orders.save_draft", other)).rejects.toMatchObject({ code: "condition" });
  await shop.advance(aWhile);
  expect(await inventory()).toMatchObject({ held: 0 });
  expect(await shop.staff("orders.draft", { id })).toMatchObject({ state: "expired" });
  await expect(
    shop.staff("orders.submit_draft", { id, revision, confirmation }),
  ).rejects.toMatchObject({ code: "condition" });
  expect(await shop.staff("orders.save_draft", other)).toMatchObject({
    state: "held",
    quote: { discount: pounds(1160) },
  });
  await expect(shop.staff("orders.save_draft", { ...input, revision })).rejects.toMatchObject({
    code: "condition",
  });
});

it("allows an order editor to find products and charge cash without granting setup rights", async () => {
  const { shop, input, id, shirt } = await outfit();
  await allowCash(shop);
  const staff = { ...mira, permissions: ["orders.read", "orders.edit", "payments.read"] as const };
  const choices = await shop.staff(
    "orders.draft_choices",
    { market: "default", language: "en-GB", search: "Oxford", cursor: null },
    { staff },
  );
  expect(choices.items).toMatchObject([{ variant: shirt, title: "Oxford shirt" }]);
  expect(choices.deliveries).toContainEqual({ id: "post", name: "Royal Mail", collects: false });

  await expect(
    shop.staff("orders.save_draft", { ...input, accountId: "someone-else" }),
  ).rejects.toMatchObject({ code: "invalid" });
  const { revision } = await shop.staff(
    "orders.save_draft",
    { ...input, payBy: "cash", accountId: null },
    { staff },
  );
  const key = { id, revision };
  const list = await shop.staff(
    "orders.list",
    { show: "drafts", limit: 10, cursor: null, search: "Sophie" },
    { staff },
  );
  expect(list.items).toMatchObject([{ id, revision }]);
  const { confirmation } = await shop.staff("orders.review_draft", key, { staff });
  expect(
    await shop.staff("orders.submit_draft", { ...key, confirmation }, { staff }),
  ).toMatchObject({ state: "placed", payment: null });
  expect(await shop.staff("orders.get", { order: id })).toMatchObject({
    payBy: "cash",
    accountId: null,
    due: pounds(11600),
  });
});

it("keeps a staff draft and its payment link out of a packer's reads", async () => {
  const { shop, input, id } = await outfit();
  const packer = { staff: { ...mira, permissions: ["orders.read", "orders.fulfil"] as const } };
  const denied = { code: "not_allowed" };
  await expect(shop.staff("orders.save_draft", input, packer)).rejects.toMatchObject(denied);
  const { revision } = await shop.staff("orders.save_draft", input);
  const key = { id, revision };
  await expect(shop.staff("orders.review_draft", key, packer)).rejects.toMatchObject(denied);
  const { confirmation } = await shop.staff("orders.review_draft", key);
  await shop.staff("orders.submit_draft", { ...key, confirmation });
  await expect(shop.staff("orders.draft", { id }, packer)).rejects.toMatchObject(denied);
  await expect(shop.staff("orders.get", { order: id }, packer)).rejects.toMatchObject({
    code: "not_found",
  });
  const list = { search: null, cursor: null, limit: 10 };
  await expect(
    shop.staff("orders.list", { ...list, show: "drafts" }, packer),
  ).rejects.toMatchObject(denied);
  for (const show of ["all", "unpaid"] as const)
    expect(await shop.staff("orders.list", { ...list, show }, packer)).toMatchObject({ items: [] });
});

it("asks for the agreed £30 deposit, then keeps one order and one reservation through placement", async () => {
  const { shop, input, id, inventory, coats } = await outfit();
  const { revision } = await shop.staff("orders.save_draft", { ...input, deposit: 3000 });
  await coats.changePrices({ M: 6000 });
  const { confirmation, current } = await shop.staff("orders.review_draft", { id, revision });
  expect(current).toMatchObject({
    total: pounds(12000),
    dueNow: pounds(3000),
    dueLater: pounds(9000),
  });
  const sent = await shop.staff("orders.submit_draft", { id, revision, confirmation });
  await shop.settle();
  expect(shop.emails[0]?.text).toContain("£90.00");
  expect(await inventory()).toMatchObject({ held: 2, toSend: 0 });
  const buyer = browserOf(shop, "another");
  const url = sent.url ?? "";
  const offer = await buyer.get(url);
  expect(offer.text).toMatch(/Order total £120\.00.*Balance.*£90\.00.*Deposit.*£30\.00/u);
  const { bank } = await buyer.agree(url);
  await shop.pay(bank ?? "");
  const receipt = await buyer.comeBack(url);
  expect(receipt.text).toMatch(/Order total £120\.00.*Deposit received £30\.00.*Balance £90\.00/u);
  expect(receipt.text).not.toContain("This order is paid");
  for (const page of [offer, receipt]) {
    expect(page.html).not.toContain("/pakshi/order/");
    expect(page.text).not.toContain(input.email);
    expect(page.text).not.toContain(input.address.line1);
  }
  expect(await shop.staff("orders.get", { order: id })).toMatchObject({
    total: pounds(12000),
    paid: pounds(3000),
    isReleased: false,
  });
  expect(await inventory()).toEqual({ stock: 1, held: 0, toSend: 2 });
  expect(await buyer.order(id)).toMatchObject({ toPay: { amount: pounds(9000) } });
});

it("withdraws the unpaid link on cancellation", async () => {
  const { shop, input, id, inventory } = await outfit();
  const { revision } = await shop.staff("orders.save_draft", input);
  const { confirmation } = await shop.staff("orders.review_draft", { id, revision });
  const sent = await shop.staff("orders.submit_draft", { id, revision, confirmation });
  await shop.staff("orders.cancel_draft", { id, revision: sent.revision });
  expect(await inventory()).toMatchObject({ held: 0 });
  expect(await shop.staff("orders.draft", { id })).toMatchObject({ state: "cancelled", url: null });
  expect((await browserOf(shop, "someone").agree(sent.url ?? "")).bank).toBeNull();
});

it("places free pickup without sending a payment request", async () => {
  const { shop, input, id, inventory } = await outfit();
  await addCode(shop, { code: "GIFT", takes: { percent: 100 }, most: 1 });
  const { revision } = await shop.staff("orders.save_draft", {
    ...input,
    delivery: "collect",
    code: "gift",
    address: { country: "GB", line1: "", line2: "", city: "", region: "", postcode: "" },
  });
  const { confirmation } = await shop.staff("orders.review_draft", { id, revision });
  const placed = await shop.staff("orders.submit_draft", { id, revision, confirmation });
  await shop.settle();
  expect(placed).toMatchObject({ state: "placed", url: null, quote: { total: pounds(0) } });
  expect(await inventory()).toEqual({ stock: 1, held: 0, toSend: 2 });
  expect(await shop.paymentsAtBank()).toEqual([]);
  expect(shop.emails.some(({ subject }) => subject === "Review your order")).toBe(false);
});

it("leaves a payment and its stock alone while the provider cannot confirm cancellation", async () => {
  const { shop, input, id, inventory } = await outfit();
  const { revision } = await shop.staff("orders.save_draft", input);
  const { confirmation } = await shop.staff("orders.review_draft", { id, revision });
  const sent = await shop.staff("orders.submit_draft", { id, revision, confirmation });
  const buyer = browserOf(shop, "buyer");
  const { bank } = await buyer.agree(sent.url ?? "");
  await shop.pay(bank ?? "");
  await shop.bankAnswers(false);
  const cancel = () => shop.staff("orders.cancel_draft", { id, revision: sent.revision });
  await expect(cancel()).rejects.toMatchObject({ code: "condition" });
  expect(await inventory()).toMatchObject({ held: 2, toSend: 0 });
  await shop.bankAnswers(true);
  await buyer.comeBack(sent.url ?? "");
  await expect(cancel()).rejects.toMatchObject({ code: "condition" });
  expect(await shop.staff("orders.get", { order: id })).toMatchObject({ paid: pounds(11600) });
  expect(await inventory()).toEqual({ stock: 1, held: 0, toSend: 2 });
});

it("flags an unchargeable deposit or balance before holding stock and again on review", async () => {
  const { shop, input, id, inventory, coats } = await outfit();
  const error = { code: "invalid", fields: ["deposit"] };
  await expect(shop.staff("orders.save_draft", { ...input, deposit: 20 })).rejects.toMatchObject(
    error,
  );
  await expect(shop.staff("orders.save_draft", { ...input, deposit: 11580 })).rejects.toMatchObject(
    error,
  );
  expect(await inventory()).toMatchObject({ held: 0 });
  const { revision } = await shop.staff("orders.save_draft", { ...input, deposit: 11500 });
  await coats.changePrices({ M: 5520 });
  await expect(shop.staff("orders.review_draft", { id, revision })).rejects.toMatchObject(error);
  expect(await shop.staff("orders.draft", { id })).toMatchObject({
    state: "held",
    url: null,
    quote: { total: pounds(11600) },
  });
  expect(shop.emails).toEqual([]);
  expect(await shop.paymentsAtBank()).toEqual([]);
});

it("compares the promised stock dates at the same price and emails the approved arrival", async () => {
  const { shop, input, id, coat } = await outfit();
  const first = "2028-03-01";
  const second = "2028-04-01";
  await shop.staff("stock.expect", {
    id: "coats",
    variant: coat,
    day: first,
    units: 2,
    sells: true,
  });
  const { revision } = await shop.staff("orders.save_draft", {
    ...input,
    items: [{ variant: coat, quantity: 2 }],
  });
  const key = { id, revision };
  const initial = await shop.staff("orders.review_draft", key);
  await shop.staff("stock.reschedule", {
    id: "coats",
    from: first,
    day: second,
    tellBuyers: false,
  });
  const review = await shop.staff("orders.review_draft", key);
  expect(review).toMatchObject({
    changed: true,
    saved: { total: pounds(11200), lines: [{ waiting: 1, comesOn: first }] },
    current: { total: pounds(11200), lines: [{ waiting: 1, comesOn: second }] },
  });
  await expect(
    shop.staff("orders.submit_draft", { ...key, confirmation: initial.confirmation }),
  ).rejects.toMatchObject({ code: "condition" });
  const sent = await shop.staff("orders.submit_draft", {
    ...key,
    confirmation: review.confirmation,
  });
  expect(sent.quote.lines).toMatchObject([{ waiting: 1, comesOn: second }]);
  await shop.staff("stock.reschedule", {
    id: "coats",
    from: second,
    day: "2028-05-01",
    tellBuyers: false,
  });
  await shop.settle();
  expect(shop.emails).toMatchObject([
    { text: expect.stringContaining("in stock on 1 April 2028") },
  ]);
});

it("keeps the reviewed staff deposit when the storefront default changes", async () => {
  const { shop, input, id } = await outfit();
  const { revision } = await shop.staff("orders.save_draft", { ...input, deposit: 3000 });
  const { confirmation } = await shop.staff("orders.review_draft", { id, revision });
  await shop.staff("ways_to_pay.save_deposit", { from: null, rate: 5000 });
  expect(await shop.staff("orders.review_draft", { id, revision })).toMatchObject({
    changed: false,
  });
  expect(await shop.staff("orders.submit_draft", { id, revision, confirmation })).toMatchObject({
    state: "submitted",
    quote: { dueNow: pounds(3000), dueLater: pounds(8600) },
  });
});

it("renews a £120 order after the link expires and honours only its new approval", async () => {
  const { shop, input, id, coats, inventory } = await outfit();
  await coats.changePrices({ M: 6000 });
  const { revision } = await shop.staff("orders.save_draft", input);
  const { confirmation } = await shop.staff("orders.review_draft", { id, revision });
  const submit = { id, revision, confirmation };
  const first = await shop.staff("orders.submit_draft", submit);
  await shop.advance(aWhile);
  expect(await inventory()).toMatchObject({ held: 0 });
  expect(await shop.staff("orders.draft", { id })).toMatchObject({ state: "expired", url: null });
  expect(await shop.staff("orders.submit_draft", submit)).toMatchObject({
    state: "expired",
    url: null,
  });
  const renewed = await shop.staff("orders.save_draft", { ...input, revision: first.revision });
  expect(renewed).toMatchObject({ state: "held", payment: null, url: null });
  const next = { id, revision: renewed.revision };
  await expect(shop.staff("orders.submit_draft", { ...next, confirmation })).rejects.toMatchObject({
    code: "condition",
  });
  const review = await shop.staff("orders.review_draft", next);
  const send = { ...next, confirmation: review.confirmation };
  const second = await shop.staff("orders.submit_draft", send);
  expect(second.url).not.toBe(first.url);
  expect(await shop.staff("orders.submit_draft", send)).toEqual(second);
  await shop.settle();
  expect(shop.emails).toMatchObject([
    { text: expect.stringContaining(first.url ?? "") },
    { text: expect.stringContaining(second.url ?? "") },
  ]);
  expect(shop.emails[0]?.text).toMatch(/Pay by\s+10 March 2027.*09:40.*(GMT|UTC|London)/u);
  expect(await inventory()).toMatchObject({ held: 2 });
  const buyer = browserOf(shop, "buyer", "sophie");
  expect((await buyer.agree(first.url ?? "")).bank).toBeNull();
  const { bank } = await buyer.agree(second.url ?? "");
  await shop.pay(bank ?? "");
  await buyer.comeBack(second.url ?? "");
  expect(await buyer.orders()).toMatchObject([{ id, total: pounds(12000) }]);
  expect(await shop.paymentsAtBank()).toMatchObject([{ minorUnits: 12000 }]);
  expect(await inventory()).toMatchObject({ held: 0, toSend: 2 });
});

it("does not replace a payment with a lost reply, even after the original hold deadline", async () => {
  const { shop, input, id } = await outfit();
  const buyer = browserOf(shop, "buyer", "sophie");
  const { revision } = await shop.staff("orders.save_draft", input);
  const { confirmation } = await shop.staff("orders.review_draft", { id, revision });
  const sent = await shop.staff("orders.submit_draft", { id, revision, confirmation });
  await shop.advance(10 * 60_000);
  const { bank } = await buyer.agree(sent.url ?? "");
  await shop.advance(31 * 60_000);
  expect(await shop.staff("orders.draft", { id })).toMatchObject({
    state: "submitted",
    url: sent.url,
  });
  await shop.pay(bank ?? "");
  await shop.bankAnswers(false);
  await buyer.comeBack(sent.url ?? "");
  await shop.advance(11 * 60_000);
  expect(await shop.staff("orders.draft", { id })).toMatchObject({ state: "submitted", url: null });
  const renew = () => shop.staff("orders.save_draft", { ...input, revision: sent.revision });
  await expect(renew()).rejects.toMatchObject({ code: "condition" });
  await shop.bankAnswers(true);
  await buyer.comeBack(sent.url ?? "");
  await shop.compareWithBank();
  await expect(renew()).rejects.toMatchObject({ code: "condition" });
  expect(await buyer.orders()).toMatchObject([{ id, total: pounds(11600) }]);
  expect(await shop.paymentsAtBank()).toMatchObject([{ minorUnits: 11600 }]);
});

it("does not reclaim a coat promised to another buyer after the payment link expired", async () => {
  const { shop, input, id, coat, inventory } = await outfit();
  const { revision } = await shop.staff("orders.save_draft", input);
  const { confirmation } = await shop.staff("orders.review_draft", { id, revision });
  const sent = await shop.staff("orders.submit_draft", { id, revision, confirmation });
  await shop.advance(aWhile);
  const buyer = browserOf(shop, "other");
  await buyer.add(coat);
  await buyer.checkout();
  await expect(
    shop.staff("orders.save_draft", { ...input, revision: sent.revision }),
  ).rejects.toMatchObject({ code: "condition" });
  expect(await shop.staff("orders.draft", { id })).toMatchObject({ state: "expired", url: null });
  expect(await inventory()).toMatchObject({ held: 0 });
});

it("keeps the last link's £116 quote visible through renewal and a contact edit until approval", async () => {
  const { shop, id, input, coats } = await outfit();
  const terms = { ...input, deposit: 3000 };
  const { revision } = await shop.staff("orders.save_draft", terms);
  const initial = await shop.staff("orders.review_draft", { id, revision });
  const sent = await shop.staff("orders.submit_draft", {
    id,
    revision,
    confirmation: initial.confirmation,
  });
  await shop.advance(aWhile);
  await coats.changePrices({ M: 6000 });
  const renewed = await shop.staff("orders.save_draft", { ...terms, revision: sent.revision });
  const updated = await shop.staff("orders.save_draft", {
    ...terms,
    revision: renewed.revision,
    phone: "01234567890",
  });
  const key = { id, revision: updated.revision };
  const review = await shop.staff("orders.review_draft", key);
  const before = { total: pounds(11600), dueNow: pounds(3000), dueLater: pounds(8600) };
  const after = { total: pounds(12000), dueNow: pounds(3000), dueLater: pounds(9000) };
  expect(review).toMatchObject({ changed: true, saved: before, current: after });
  expect(renewed).toMatchObject({ previous: before, quote: after });
  expect(await shop.staff("orders.draft", { id })).toMatchObject({
    previous: before,
    quote: after,
  });
  const approved = await shop.staff("orders.submit_draft", {
    ...key,
    confirmation: review.confirmation,
  });
  expect(approved).toMatchObject({ previous: null, quote: after });
});

it("compares a postponed arrival after a phone edit without flagging the phone itself", async () => {
  const { shop, input, coat, id } = await outfit();
  const terms = { ...input, items: [{ variant: coat, quantity: 2 }] };
  await shop.staff("stock.expect", {
    id: "coats",
    variant: coat,
    day: "2028-03-01",
    units: 1,
    sells: true,
  });
  const first = await shop.staff("orders.save_draft", terms);
  const same = await shop.staff("orders.save_draft", {
    ...terms,
    revision: first.revision,
    phone: "01234567890",
  });
  await shop.staff("stock.reschedule", {
    id: "coats",
    from: "2028-03-01",
    day: "2028-04-01",
    tellBuyers: false,
  });
  const edited = await shop.staff("orders.save_draft", {
    ...terms,
    revision: same.revision,
    phone: "01234567891",
  });
  expect(await shop.staff("orders.review_draft", { id, revision: edited.revision })).toMatchObject({
    changed: true,
    saved: { lines: [{ comesOn: "2028-03-01" }] },
    current: { lines: [{ comesOn: "2028-04-01" }] },
  });
  expect(same).toMatchObject({ previous: null });
});

it("separates gross line prices, the named promotion and cash rounding in both quotes", async () => {
  const { shop, input, id, coats } = await outfit();
  await coats.changePrices({ M: 6000 });
  await addCode(shop, { code: "SPRING", takes: { percent: 10 } });
  await allowCash(shop, { fee: 55 });
  const discounted = await shop.staff("orders.save_draft", { ...input, code: "spring" });
  const expected = {
    lines: [
      { gross: pounds(6000), total: pounds(5400) },
      { gross: pounds(6000), total: pounds(5400) },
    ],
    code: "SPRING",
    discount: pounds(1200),
    rounding: pounds(0),
    total: pounds(10800),
  };
  expect(discounted.quote).toMatchObject(expected);
  const cash = await shop.staff("orders.save_draft", {
    ...input,
    revision: discounted.revision,
    code: "spring",
    payBy: "cash",
  });
  const rounded = {
    code: "SPRING",
    discount: pounds(1200),
    rounding: pounds(55),
    fee: pounds(55),
    total: pounds(10800),
  };
  expect(cash.quote).toMatchObject(rounded);
  expect(await shop.staff("orders.review_draft", { id, revision: cash.revision })).toMatchObject({
    saved: expected,
    current: rounded,
    changed: true,
  });
});

it("names the old and new promotion even when both give the same discount", async () => {
  const { shop, input, id } = await outfit();
  await addCode(shop, { code: "FIRST", takes: { percent: 10 } });
  await addCode(shop, { code: "SECOND", takes: { percent: 10 } });
  const original = await shop.staff("orders.save_draft", { ...input, code: "FIRST" });
  const { revision } = await shop.staff("orders.save_draft", {
    ...input,
    code: "SECOND",
    revision: original.revision,
  });
  expect(await shop.staff("orders.review_draft", { id, revision })).toMatchObject({
    changed: true,
    saved: { code: "FIRST", discount: pounds(1160) },
    current: { code: "SECOND", discount: pounds(1160) },
  });
});

it("distinguishes held, expired, submitted and uncertain payments in the draft queue", async () => {
  const { shop, id, input } = await outfit();
  const page = { search: null, cursor: null, limit: 10 };
  const checkList = async (draftState: string) => {
    const studio = await shop.staff("orders.list", { ...page, show: "drafts" });
    const business = await shop.staff("orders.drafts", page, { staff: null });
    expect(studio.items).toMatchObject([{ id, draftState }]);
    expect(business.items).toMatchObject([{ id, draftState }]);
  };
  const first = await shop.staff("orders.save_draft", input);
  await checkList("held");
  await shop.advance(aWhile);
  await checkList("expired");
  const { revision } = await shop.staff("orders.save_draft", {
    ...input,
    revision: first.revision,
  });
  const { confirmation } = await shop.staff("orders.review_draft", { id, revision });
  const sent = await shop.staff("orders.submit_draft", { id, revision, confirmation });
  await checkList("submitted");
  const buyer = browserOf(shop, "anonymous");
  const { bank } = await buyer.agree(sent.url ?? "");
  await shop.pay(bank ?? "");
  await shop.bankAnswers(false);
  await buyer.comeBack(sent.url ?? "");
  await checkList("checking");
  await shop.advance(aWhile);
  await checkList("checking");
});

it("compares with the latest save when a price returns to the earlier quote before review", async () => {
  const { shop, input, id, coats } = await outfit();
  const saved = await shop.staff("orders.save_draft", input);
  await coats.changePrices({ M: 6000 });
  const { revision } = await shop.staff("orders.save_draft", {
    ...input,
    revision: saved.revision,
  });
  await coats.changePrices({ M: 5600 });
  const before = { total: pounds(12000) };
  const after = { total: pounds(11600) };
  const comparison = { changed: true, saved: before, current: after };
  expect(await shop.staff("orders.review_draft", { id, revision })).toMatchObject(comparison);

  const edited = await shop.staff("orders.save_draft", {
    ...input,
    revision,
    phone: "01234567890",
  });
  expect(edited).toMatchObject({ previous: before, quote: after });
  expect(await shop.staff("orders.draft", { id })).toMatchObject({
    previous: before,
    quote: after,
  });
  expect(await shop.staff("orders.review_draft", { id, revision: edited.revision })).toMatchObject(
    comparison,
  );
});
