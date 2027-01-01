import { expect, type Route } from "@playwright/test";
import { beforeEach, it } from "vitest";

import {
  addJumper,
  delayRequest,
  holdReply,
  loseReply,
  messagesOn,
  millStreet,
  openStudio,
  order,
  pay,
  settle,
  staff,
} from "./school";

beforeEach(async () => {
  await staff.call("invoices.save_issuer", {
    id: null,
    issuer: millStreet,
    next: { invoice: null, credit_note: null },
  });
  await staff.call("ways_to_pay.save_deposit", { from: null, rate: 2500 });
});

async function paidOrder() {
  const shirt = await addJumper("Oxford shirt", 4, { price: 3000, postage: 0 });
  const coat = await addJumper("Field coat", 4, { price: 6000, postage: 0 });
  await order([shirt.small, shirt.medium, coat.medium]);
  const {
    items: [placed],
  } = await staff.call("orders.list", { show: "all", search: null, cursor: null, limit: 1 });
  if (!placed) throw new Error("Missing order");
  const { id, number } = placed;
  const { funding, lines } = await staff.call("orders.get", { order: id });
  const balance = funding?.payments.find((payment) => payment.state === "open");
  if (!funding || !balance) throw new Error("Missing balance");
  const { link } = await staff.call("money.payment", { id: balance.id });
  if (!link) throw new Error("Missing payment link");
  await pay(link, "paid");
  await settle();
  const shipShirts = () =>
    staff.call("orders.send", {
      id,
      tracking: "Shirts",
      items: lines
        .filter((line) => line.product === shirt.product)
        .map((line) => ({ line: line.id, quantity: 1 })),
    });
  return { id, number, shirt, coat, funding, balance, shipShirts };
}

async function reviseCoat(price: number, delivery: "split" | "together" = "split") {
  const { id, number, coat, balance, shipShirts } = await paidOrder();
  if (delivery === "split") await shipShirts();
  await staff.call("shop.set_prices", {
    changes: [
      {
        product: coat.product,
        variant: coat.small,
        price: { from: { $money: [6000, "GBP"] }, to: { $money: [price, "GBP"] } },
      },
    ],
  });
  const { revision, lines } = await staff.call("orders.get", { order: id });
  const current = lines.find((line) => line.variant === coat.medium);
  if (!current) throw new Error("Missing coat");
  const request = { id, revision, line: current.id, variant: coat.small };
  const { reviewed } = await staff.call("orders.review_revision", request);
  await staff.call("orders.apply_revision", { ...request, reviewed, buyerApproved: true });
  await settle();
  if (delivery === "together") await staff.call("orders.send", { id, tracking: "All items" });
  const page = await openStudio();
  await page.goto(new URL(`/studio/orders/${number}`, page.url()).href);
  return { page, id, balance: balance.id };
}

it("records both shirts before staff approve a refund against the deposit and balance", async () => {
  const { id, number, shirt, funding, balance, shipShirts } = await paidOrder();
  await shipShirts();
  await staff.call("orders.send", { id, tracking: "Coat" });

  const page = await openStudio({ width: 390, height: 844 });
  await page.goto(new URL(`/studio/orders/${number}`, page.url()).href);
  const activity = page.getByRole("group", { name: "What happened" });
  await expect(activity).toContainText("paid the £30.00 deposit");
  await expect(activity).toContainText("paid the £90.00 balance");
  await expect(activity).not.toContainText("paid £120.00");
  await expect(page.getByRole("link", { name: "Balance", exact: true })).toHaveAttribute(
    "href",
    `/studio/payments/${balance.id}`,
  );
  await page.getByRole("link", { name: "Return or refund" }).press("Enter");
  await page.getByRole("link", { name: "The customer sent items back" }).press("Enter");
  await page.getByRole("link", { name: "Parcel 1" }).press("Enter");
  await page.getByRole("combobox", { name: /Condition .* Oxford shirt, S/u }).click();
  await page.getByRole("option", { name: "Good, return to stock" }).click();
  await page.getByRole("combobox", { name: /Condition .* Oxford shirt, M/u }).click();
  await page.getByRole("option", { name: "Damaged, set aside" }).click();
  await page.getByRole("radio", { name: "Review refund" }).click();
  await page.getByRole("button", { name: "Save inspection" }).press("Enter");
  await expect(page.getByText("£30.00 of £30.00")).toBeVisible();
  await expect(page.getByText("£30.00 of £90.00")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Review refund" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Refund £60.00" })).toBeFocused();
  expect(await staff.call("orders.refunds", { id })).toEqual([]);
  const stock = await staff.call("stock.of", { products: [shirt.product] });
  expect(Object.fromEntries(stock.map(({ options, free }) => [options["Size"], free]))).toEqual({
    S: 4,
    M: 3,
  });

  await page.reload();
  await loseReply(page, "orders.approve_refund");
  const refund = page.getByRole("button", { name: "Refund £60.00" });
  await refund.press("Enter");
  await expect(page.getByText(/Check your connection/u)).toBeVisible();
  await refund.press("Enter");
  await expect(page.getByRole("heading", { name: "Refunds", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Check status: Balance" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^(Retry|Refund) £/u })).toHaveCount(0);
  await settle();
  await page.reload();
  await expect(page.getByText("£30.00 refunded")).toHaveCount(2);
  const refunds = page.getByRole("group", { name: "Refunds", exact: true });
  await expect(refunds).toContainText(/Retained after refunds\s*£60\.00\s*Tax retained\s*£10\.00/u);
  const [deposit] = funding.payments;
  expect(await staff.call("orders.refunds", { id })).toMatchObject([
    {
      amount: { $money: [6000, "GBP"] },
      credits: [{ amount: { $money: [6000, "GBP"] }, tax: { $money: [1000, "GBP"] } }],
      parts: [
        { payment: deposit?.id, amount: { $money: [3000, "GBP"] }, state: "confirmed" },
        { payment: balance.id, amount: { $money: [3000, "GBP"] }, state: "confirmed" },
      ],
    },
  ]);

  await page.getByRole("link", { name: "Asha Verma", exact: true }).press("Enter");
  const spend = page.getByRole("group", { name: "Net spend" });
  await expect(spend).toContainText(
    /Purchases\s*£120\.00.*Refunded\s*£60\.00.*Retained\s*£60\.00/su,
  );
  await page.getByRole("link", { name: "Balance", exact: true }).press("Enter");

  await expect(page).toHaveURL(new RegExp(balance.id, "u"));
  await expect(page.getByText("Paid, £30.00 refunded", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Refund…" })).toHaveCount(0);
  const receipts = page.getByRole("group", { name: "Payment history" });
  await expect(receipts.getByRole("link", { name: "Deposit" })).toHaveAttribute(
    "href",
    `/studio/payments/${deposit?.id}`,
  );
  await expect(receipts.getByRole("listitem").filter({ hasText: "Balance" })).toContainText(
    /Paid\s*£90\.00.*Refunded\s*£30\.00.*Retained\s*£60\.00/su,
  );
});

it("exchanges a shipped shirt while a higher coat price keeps dispatch on hold", async () => {
  const { page, id } = await reviseCoat(7800);
  await expect(page.getByText("£18.00 still to pay")).toBeVisible();
  await page.getByRole("link", { name: "Return or refund" }).click();
  await page.getByRole("link", { name: "The customer sent items back" }).click();
  await page.getByRole("combobox", { name: /Condition .* Oxford shirt, S/u }).click();
  await page.getByRole("option", { name: "Good, return to stock" }).click();
  await page.getByRole("radio", { name: "Exchange items" }).click();
  await page.getByRole("button", { name: "Save inspection" }).click();
  await page.getByRole("combobox", { name: "1 × Oxford shirt, S" }).click();
  await page.getByRole("option", { name: /Oxford shirt, M/u }).click();
  await page.getByRole("button", { name: "Review exchange" }).click();
  await expect(page.getByText(/No charge or refund is needed/u)).toBeVisible();
  await page.getByRole("button", { name: "Confirm exchange" }).click();
  await expect(page.getByText("Difference · £0.00")).toBeVisible();
  await page.getByRole("link", { name: "Original order" }).click();
  await expect(page.getByText("£18.00 still to pay")).toBeVisible();
  expect(await staff.call("orders.get", { order: id })).toMatchObject({
    isReleased: false,
    returns: [{ resolution: "exchange" }],
    funding: { due: { $money: [1800, "GBP"] } },
  });
});

it("keeps a carrier replacement on hold until the revised balance is paid", async () => {
  const { page, id } = await reviseCoat(7800);
  await page.getByRole("link", { name: "Return or refund" }).click();
  await page.getByRole("link", { name: "The carrier returned a parcel" }).click();
  await page.getByRole("radio", { name: "Review replacement" }).click();
  await page.getByRole("button", { name: "Review replacement" }).click();
  await page.getByRole("combobox", { name: "Reported reason" }).click();
  await page.getByRole("option", { name: "Delivery refused" }).click();
  await expect(page.getByText(/No new charge/u)).toBeVisible();
  await page.getByRole("button", { name: "Create replacement" }).click();
  await expect(page.getByText("Replacement for parcel 1 · Delivery refused")).toBeVisible();
  await expect(page.getByText("£18.00 still to pay")).toBeVisible();
  expect(await staff.call("orders.get", { order: id })).toMatchObject({
    isReleased: false,
    parcels: [{ decided: "again" }],
    funding: { due: { $money: [1800, "GBP"] } },
  });
});

it("keeps a coat credit on the balance payment after a shirt refund", async () => {
  const { page, id, balance } = await reviseCoat(4800);
  await page.getByRole("link", { name: "Return or refund" }).click();
  await page.getByRole("link", { name: "The customer sent items back" }).click();
  await page.getByRole("combobox", { name: /Condition .* Oxford shirt, M/u }).click();
  await page.getByRole("option", { name: "Good, return to stock" }).click();
  await page.getByRole("radio", { name: "Review refund" }).click();
  await page.getByRole("button", { name: "Save inspection" }).click();
  await page.getByRole("button", { name: "Refund £30.00" }).click();
  await expect(page.getByRole("heading", { name: "Refunds", exact: true })).toBeVisible();
  await settle();
  await page.reload();
  const credit = page.getByText("£12.00 credit to refund", { exact: true });
  await expect(credit).toBeVisible();
  const documents = () => staff.call("invoices.about", { source: "shop", sourceId: id });
  const before = await documents();
  await page.getByRole("link", { name: "Return or refund" }).click();
  await page.getByRole("link", { name: "Refund without a return" }).click();
  await expect(page.getByRole("radio", { name: /Balance/u })).toBeChecked();
  await expect(page.getByRole("radio", { name: /Deposit/u })).toHaveCount(0);
  await page.getByRole("button", { name: "Review refund" }).click();
  await page.getByRole("button", { name: "Refund £12.00" }).click();
  await expect(page.getByRole("group", { name: "Refunds", exact: true })).toContainText(
    "From existing credit",
  );
  await settle();
  await page.reload();
  await expect(page.getByText("£12.00 refunded")).toBeVisible();
  await expect(credit).toHaveCount(0);
  expect((await documents()).map((one) => one.number)).toEqual(before.map((one) => one.number));
  expect(await staff.call("orders.refunds", { id })).toMatchObject([
    { creditAmount: { $money: [3000, "GBP"] } },
    {
      credits: [],
      creditAmount: { $money: [0, "GBP"] },
      parts: [{ payment: balance, amount: { $money: [1200, "GBP"] } }],
    },
  ]);
});

it("includes a price reduction in a failed delivery refund without crediting it twice", async () => {
  const { page, id } = await reviseCoat(4800, "together");
  await page.getByRole("link", { name: "Return or refund" }).click();
  await page.getByRole("link", { name: "The carrier returned a parcel" }).click();
  await page.getByRole("radio", { name: "Review refund" }).click();
  await page.getByRole("button", { name: "Save inspection" }).click();
  await expect(page.getByText("£30.00 of £30.00")).toBeVisible();
  await expect(page.getByText("£90.00 of £90.00")).toBeVisible();
  await expect(
    page.getByText("One credit note for £108.00 against the original invoice."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Refund £120.00" }).click();
  await expect(page.getByRole("heading", { name: "Refunds", exact: true })).toBeVisible();
  await settle();
  expect(await staff.call("orders.refunds", { id })).toMatchObject([
    {
      amount: { $money: [12000, "GBP"] },
      creditAmount: { $money: [10800, "GBP"] },
      parts: [{ state: "confirmed" }, { state: "confirmed" }],
    },
  ]);
});

it.each([
  {
    refund: "12",
    notice: "The existing credit covers this refund. No new credit note is needed.",
    extra: 0,
  },
  { refund: "15", notice: "One credit note for £3.00 against the original invoice.", extra: 300 },
])(
  "shows the new credit needed to refund £$refund after a £12 price reduction",
  async ({ refund, notice, extra }) => {
    const { page, id } = await reviseCoat(4800);
    await page.getByRole("link", { name: "Return or refund" }).click();
    await page.getByRole("link", { name: "Refund without a return" }).click();
    await expect(page.getByRole("radio", { name: /Balance/u })).toBeChecked();
    await expect(page.getByRole("radio", { name: /Deposit/u })).toHaveCount(0);
    if (extra) await page.getByRole("textbox", { name: "Refund amount" }).fill(refund);
    await page.getByRole("button", { name: "Review refund" }).click();
    await expect(page.getByText(notice)).toBeVisible();
    if (extra) await expect(page.getByText("Additional goodwill")).toBeVisible();
    await expect(page.getByText("From existing credit")).toBeVisible();
    await page.getByRole("button", { name: `Refund £${refund}.00` }).click();
    await expect(page.getByRole("heading", { name: "Refunds", exact: true })).toBeVisible();
    await settle();
    expect(await staff.call("orders.refunds", { id })).toMatchObject([
      { creditAmount: { $money: [extra, "GBP"] } },
    ]);
  },
);

it("restores the previous coat size without refunding the unpaid upgrade after a shirt return", async () => {
  const { page, id } = await reviseCoat(7800);
  await page.getByRole("link", { name: "Return or refund" }).click();
  await page.getByRole("link", { name: "The customer sent items back" }).click();
  await page.getByRole("combobox", { name: /Condition .* Oxford shirt, S/u }).click();
  await page.getByRole("option", { name: "Good, return to stock" }).click();
  await page.getByRole("radio", { name: "Review refund" }).click();
  await page.getByRole("button", { name: "Save inspection" }).click();
  await page.getByRole("button", { name: "Refund £30.00" }).click();
  await expect(page.getByRole("heading", { name: "Refunds", exact: true })).toBeVisible();
  await settle();
  await page.reload();
  await expect(page.getByText("£18.00 still to pay")).toBeVisible();
  await page.getByRole("link", { name: "Edit order" }).press("Enter");
  await page.getByRole("combobox", { name: "Replacement" }).click();
  await page.getByRole("option", { name: "Field coat, M" }).click();
  await page.getByRole("link", { name: "Review change" }).press("Enter");
  const review = page.getByRole("group", { name: "Revision 3" });
  await expect(review).toContainText(/Price difference\s*-£18\.00/u);
  await expect(review).toContainText(/Previous total\s*£138\.00\s*Total\s*£120\.00/u);
  await expect(review).toContainText(/Balance due\s*£0\.00/u);
  await expect(review).toContainText(/Credit\s*£0\.00/u);
  await expect(page.getByRole("group", { name: "Before this change" })).toContainText(
    /Retained\s*£90\.00/u,
  );
  await page.getByRole("checkbox", { name: /buyer approved/u }).check();
  await page.getByRole("button", { name: "Save revision" }).press("Enter");
  await expect(page.getByRole("button", { name: "Pack last parcel" })).toBeVisible();
  expect(await staff.call("orders.get", { order: id })).toMatchObject({
    total: { $money: [12000, "GBP"] },
    things: [{ title: "Field coat", options: { Size: "M" } }],
    funding: { retained: { $money: [9000, "GBP"] }, refunded: { $money: [3000, "GBP"] } },
  });
});

async function loseCarrierReply(beforeRefresh?: (id: string) => Promise<void>) {
  const { id, number, shipShirts } = await paidOrder();
  await shipShirts();
  const page = await openStudio({ width: 390, height: 844 });
  await page.goto(new URL(`/studio/orders/${number}`, page.url()).href);
  await page.getByRole("link", { name: "Return or refund" }).click();
  await page.getByRole("link", { name: "The carrier returned a parcel" }).click();
  await page.getByRole("combobox", { name: /Condition .* Oxford shirt, M/u }).click();
  await page.getByRole("option", { name: "Damaged, set aside" }).click();
  await page.getByRole("radio", { name: "Review refund" }).click();
  const report = Promise.withResolvers<Route>();
  await page.route("**/staff/call", (route) => {
    if (!route.request().postData()?.includes('"orders.report"')) return route.continue();
    report.resolve(route);
  });
  const save = page.getByRole("button", { name: "Save inspection" });
  await save.press("Enter");
  const request = await report.promise;
  await request.fetch();
  await beforeRefresh?.(id);
  await request.abort("connectionreset");
  await page.unroute("**/staff/call");
  await expect(page.getByText(/Check your connection/u)).toBeVisible();
  return { page, id, save };
}

it("retries an inspection in place when the carrier report saved but its reply was lost", async () => {
  const { page, id, save } = await loseCarrierReply();
  await save.press("Enter");
  await expect(page.getByRole("button", { name: "Refund £60.00" })).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "Oxford shirt, M" })).toContainText(
    "Set aside · 1",
  );
  expect(await staff.call("orders.get", { order: id })).toMatchObject({
    parcels: [{ observations: [{ state: "back", applied: true }] }],
    returns: [
      {
        from: "carrier",
        parcel: 1,
        resolution: null,
        things: [{ restock: true }, { restock: false }],
      },
    ],
  });
  expect(await staff.call("orders.refunds", { id })).toEqual([]);
});

it("keeps a colleague's corrected condition when retrying a lost carrier report", async () => {
  const { page, id, save } = await loseCarrierReply((order) =>
    staff.call("orders.report", { id: order, parcel: 1, state: "back", unfit: [] }),
  );
  await save.press("Enter");
  await expect(page.getByText(/order changed/u)).toBeVisible();
  expect(await staff.call("orders.get", { order: id })).toMatchObject({
    parcels: [{ state: "back", decided: null, things: [{ unfit: 0 }, { unfit: 0 }] }],
    returns: [],
  });
});

it("doesn't call a parcel reported when a lost inspection has already taken it back", async () => {
  const { id, number, shipShirts } = await paidOrder();
  await shipShirts();
  const page = await openStudio();
  await page.goto(new URL(`/studio/orders/${number}/returns?step=carrier`, page.url()).href);
  await page
    .getByRole("radio", { name: "Cancel these items and return sellable units to stock" })
    .click();
  await loseReply(page, "orders.inspect_return");
  const save = page.getByRole("button", { name: "Save inspection" });
  await save.click();
  await expect(page.getByText(/Check your connection/u)).toBeVisible();

  await page.getByRole("combobox", { name: /Condition .* Oxford shirt, M/u }).click();
  await page.getByRole("option", { name: "Damaged, set aside" }).click();
  await page.getByRole("radio", { name: "Record the condition" }).click();
  await save.click();
  await expect(page.getByRole("alert").first()).toContainText(/changed|decided/u);
  await expect(page).toHaveURL(/returns/u);
  expect((await staff.call("orders.get", { order: id })).returns).toMatchObject([
    { things: [{ restock: true }, { restock: true }] },
  ]);
});

it("doesn't refund goodwill twice when staff review it again after a lost reply", async () => {
  const { id, number, shipShirts } = await paidOrder();
  await shipShirts();
  const page = await openStudio();
  await page.goto(new URL(`/studio/orders/${number}/returns?step=goodwill`, page.url()).href);
  await page.getByRole("radio", { name: /Balance/u }).click();
  const amount = page.getByRole("textbox", { name: "Refund amount" });
  await amount.fill("10");
  await page.getByRole("button", { name: "Review refund" }).click();
  await loseReply(page, "orders.approve_refund");
  await page.getByRole("button", { name: "Refund £10.00" }).click();
  await expect(page.getByText(/Check your connection/u)).toBeVisible();

  await page.getByRole("button", { name: "Change refund amount" }).click();
  await page.getByRole("radio", { name: /Balance/u }).click();
  await amount.fill("15");
  await page.getByRole("button", { name: "Review refund" }).click();
  await page.getByRole("button", { name: "Refund £15.00" }).click();
  await expect(messagesOn(page).getByText(/Your first try worked/u)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Refunds", exact: true })).toBeVisible();
  expect(await staff.call("orders.refunds", { id })).toMatchObject([
    { amount: { $money: [1000, "GBP"] } },
  ]);
});

/** Two parcels came back and were inspected: the shirts for £60, and then the coat for £60. */
async function twoReturns() {
  const { id, number, balance, shipShirts } = await paidOrder();
  await shipShirts();
  await staff.call("orders.send", { id, tracking: "Coat" });
  const sent = (await staff.call("orders.get", { order: id })).parcels;
  for (const { number: parcel, things } of sent)
    await staff.call("orders.inspect_return", {
      id,
      once: `parcel-${parcel}`,
      revision: (await staff.call("orders.get", { order: id })).revision,
      parcel,
      from: "buyer",
      things: things.map(({ line, quantity }) => ({ line, quantity, restock: true })),
    });
  const page = await openStudio();
  await page.goto(new URL(`/studio/orders/${number}/returns`, page.url()).href);
  const review = page.getByRole("link", { name: "Review refund" });
  await expect(review).toHaveCount(2);
  const approve = page.getByRole("button", { name: "Refund £60.00" });
  const refunded = async () =>
    (await staff.call("orders.refunds", { id }))
      .map(({ inspection }) => inspection)
      .toSorted((one, other) => String(one).localeCompare(String(other)));
  return { page, id, balance: balance.id, review, approve, refunded };
}

it("refunds a second return while the first approval has no answer, and then settles the first", async () => {
  const { page, review, approve, refunded } = await twoReturns();
  await loseReply(page, "orders.approve_refund");
  const first = new URL(
    (await review.first().getAttribute("href")) ?? "",
    page.url(),
  ).searchParams.get("inspection");
  await review.first().click();
  await approve.click();
  await expect(page.getByText(/Check your connection/u)).toBeVisible();
  expect(await refunded()).toEqual([first]);

  await page.getByRole("link", { name: "Return or refund" }).first().click();
  const other = page.locator(`a[href*="step=refund"]:not([href*="${first}"])`);
  await loseReply(page, "orders.approve_refund", { before: true });
  await other.click();
  await approve.click();
  await expect(page.getByText(/Check your connection/u)).toBeVisible();
  expect(await refunded()).toEqual([first]);

  // Each of them still knows its own approval.
  await page.goBack();
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`inspection=${first}`, "u"));
  await expect(page.getByText(/An earlier try got no answer/u)).toBeVisible();
  await page.goForward();
  await page.goForward();
  await approve.click();
  await expect(page.getByRole("heading", { name: "Refunds", exact: true })).toBeVisible();
  await expect(messagesOn(page).getByText(/Your first try worked/u)).toBeHidden();
  expect(await refunded()).toEqual(["parcel-1", "parcel-2"]);
});

it("settles an approval after another review was refused, without a second refund", async () => {
  const { page, review, approve, refunded } = await twoReturns();
  await loseReply(page, "orders.approve_refund");
  await review.first().click();
  await approve.click();
  await expect(page.getByText(/Check your connection/u)).toBeVisible();
  await page.getByRole("button", { name: "Review again" }).click();
  await expect(messagesOn(page).getByText(/changed this order/u)).toBeVisible();
  await page.getByRole("link", { name: "Return or refund" }).first().click();
  await page.goBack();
  await approve.click();
  await expect(page.getByRole("heading", { name: "Refunds", exact: true })).toBeVisible();
  expect(await refunded()).toHaveLength(1);
});

it("settles a lost exchange later, and hides it from somebody who may not exchange any longer", async () => {
  const { page } = await twoReturns();
  const overview = page.getByRole("link", { name: "Return or refund" }).first();
  const confirm = page.getByRole("button", { name: "Confirm exchange" });
  await page.getByRole("link", { name: "Exchange items" }).last().click();
  await page.getByRole("combobox", { name: "1 × Field coat, M" }).click();
  await page.getByRole("option", { name: /Field coat, S/u }).click();
  await page.getByRole("button", { name: "Review exchange" }).click();
  await loseReply(page, "orders.exchange");
  await confirm.click();
  await expect(page.getByText(/Check your connection/u)).toBeVisible();

  await overview.click();
  await page.route("**/staff/call", (route) =>
    route.request().postData()?.includes('"call":"orders.exchange_choices"')
      ? route.fulfill({
          json: {
            refused: { _tag: "Refusal", code: "not_allowed", message: "Your role can't do this." },
          },
        })
      : route.fallback(),
  );
  await page.goBack();
  await expect(page.getByText("Your role can't do this.")).toBeVisible();
  await expect(confirm).toBeHidden();
  await expect(page.getByText(/Field coat, S/u)).toBeHidden();

  await page.unrouteAll();
  await overview.click();
  await page.goBack();
  await expect(page.getByText("1 × Field coat, S")).toBeVisible();
  await confirm.click();
  await expect(messagesOn(page).getByText("Exchange confirmed")).toBeVisible();
  const { items } = await staff.call("orders.list", {
    show: "all",
    search: null,
    cursor: null,
    limit: 10,
  });
  expect(items).toHaveLength(2);
});

it("reviews a return again after the order changed, and refuses the delayed approval", async () => {
  const { page, id, balance, review, approve, refunded } = await twoReturns();
  const arrive = await delayRequest(page, "orders.approve_refund");
  await review.first().click();
  await approve.click();
  await expect(page.getByText(/Check your connection/u)).toBeVisible();

  const goodwill = {
    id,
    for: { kind: "goodwill", payment: balance, amount: { $money: [1000, "GBP"] } },
  } as const;
  const { seen } = await staff.call("orders.review_refund", goodwill);
  await staff.call("orders.approve_refund", { ...goodwill, seen, once: "goodwill" });
  await settle();
  await approve.click();
  await expect(page.getByText(/An earlier try got no answer/u)).toBeVisible();
  await page.getByRole("button", { name: "Review again" }).click();
  await expect(page.getByText(/An earlier try got no answer/u)).toBeHidden();
  await page.getByRole("button", { name: /^Refund £/u }).click();
  await expect(page.getByRole("heading", { name: "Refunds", exact: true })).toBeVisible();
  expect(await arrive()).toMatchObject({ refused: { code: "condition", earlier: "saved" } });
  expect(await refunded()).toHaveLength(2);
});

it("keeps an approval without an answer open when staff close the question for a code", async () => {
  const { page, review, approve, refunded } = await twoReturns();
  await loseReply(page, "orders.approve_refund");
  await review.first().click();
  await approve.click();
  await expect(page.getByText(/Check your connection/u)).toBeVisible();

  // The owner of a local site needs no code, so this stands for the door of a deployed one.
  await page.route("**/staff/call", (route) =>
    route.request().postData()?.includes('"call":"orders.approve_refund"')
      ? route.fulfill({
          json: {
            refused: {
              _tag: "Refusal",
              code: "second_step",
              message: "Enter the code from your app.",
              fields: ["code"],
            },
          },
        })
      : route.fallback(),
  );
  await approve.click();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByText(/An earlier try got no answer/u)).toBeVisible();
  await page.unrouteAll();
  await approve.click();
  await expect(page.getByRole("heading", { name: "Refunds", exact: true })).toBeVisible();
  expect(await refunded()).toHaveLength(1);
});

it("stays at the return that staff went on to when an earlier approval is answered", async () => {
  const { page, review, approve, refunded } = await twoReturns();
  const held = holdReply(page, "orders.approve_refund");
  await review.first().click();
  await approve.click();
  const release = await held;
  await page.getByRole("link", { name: "Return or refund" }).first().click();
  await review.last().click();
  await expect(approve).toBeEnabled();
  const there = page.url();
  const refreshed = page.waitForResponse((response) =>
    Boolean(response.request().postData()?.includes('"call":"orders.get"')),
  );
  await release();
  await settle();
  await expect.poll(refunded).toHaveLength(1);
  await refreshed;
  await expect(approve).toBeEnabled();
  expect(page.url()).toBe(there);
});

it("cancels a lost parcel once when the reply to its refund is lost", async () => {
  const { id, number, shipShirts } = await paidOrder();
  await shipShirts();
  await staff.call("orders.report", { id, parcel: 1, state: "lost" });
  const page = await openStudio();
  await page.goto(new URL(`/studio/orders/${number}`, page.url()).href);
  await page.getByRole("button", { name: "Cancel these items…" }).click();
  const dialog = page.getByRole("dialog");
  const refund = dialog.getByRole("button", { name: /^Refund/u });
  await loseReply(page, "orders.cancel_parcel_and_refund");
  await refund.click();
  await expect(dialog).toContainText("Check your connection");
  // The courier finds the parcel, so what is known of its things changes.
  await staff.call("orders.report", { id, parcel: 1, state: "back", unfit: [] });
  await refund.click();
  await expect(dialog).toBeHidden();
  expect(await staff.call("orders.refunds", { id })).toHaveLength(1);
  expect((await staff.call("orders.get", { order: id })).returns).toHaveLength(1);
});
