import { expect } from "@playwright/test";
import { beforeEach, it } from "vitest";

import {
  addJumper,
  millStreet,
  openBrowser,
  openCheckout,
  openStudio,
  settle,
  staff,
} from "./school";

beforeEach(async () => {
  await staff.call("invoices.save_issuer", {
    id: null,
    issuer: millStreet,
    next: { invoice: null, credit_note: null },
  });
});

async function cashOrder(kind: "single" | "split" | "renamed") {
  const split = kind !== "single";
  const renamed = kind === "renamed";
  await staff.call("ways_to_pay.save_cash", {
    isOn: true,
    fee: { $money: [0, "GBP"] },
    most: null,
    onlyWhole: renamed,
    deliveries: null,
  });
  const { product, small } = await addJumper("Wool coat", 2, {
    price: renamed ? 1050 : 2000,
    postage: 0,
  });
  const buyer = await openCheckout(split ? [small, small] : [small]);
  await buyer.getByLabel("Email address").fill("cara@home.example");
  await buyer.getByLabel("Name", { exact: true }).fill("Cara Rao");
  await buyer.getByLabel("Street and number").fill("1 Mill Street");
  await buyer.getByLabel("Town").fill("Leeds");
  await buyer.getByLabel("Postcode").fill("LS1 1AA");
  await buyer.getByRole("radio", { name: /Cash on delivery/u }).check();
  await buyer
    .getByRole("button", {
      name: renamed ? "Order for £21.00" : split ? "Order for £40.00" : "Order for £20.00",
    })
    .click();
  await expect(buyer.getByRole("heading", { level: 1 })).toHaveText("Thank you, Cara Rao");
  const {
    items: [placed],
  } = await staff.call("orders.list", { show: "to_send", search: null, cursor: null, limit: 1 });
  if (!placed) throw new Error("Missing order");
  const { id, number } = placed;
  const get = () => staff.call("orders.get", { order: id });
  const [line] = (await get()).lines;
  if (!line) throw new Error("Missing coat");
  if (split) {
    await staff.call("orders.send", {
      id,
      tracking: "FIRST",
      items: [{ line: line.id, quantity: 1 }],
    });
    await staff.call("orders.report", { id, parcel: 1, state: "delivered" });
  }
  if (renamed) {
    await staff.call("orders.change_buyer", {
      id,
      revision: (await get()).revision,
      name: "Cara Ray",
      email: "cara@home.example",
      phone: null,
      address: { ...millStreet.place, line1: "2 Mill Street" },
    });
  }
  await staff.call("orders.send", { id, tracking: "LATE" });
  const stock = async () =>
    (await staff.call("stock.of", { products: [product] })).find(
      (one) => one.options["Size"] === "S",
    )?.free;
  return { id, number, line, get, stock };
}

it("restocks an unpaid cash parcel without offering a refund", async () => {
  const { id, number, get, stock } = await cashOrder("single");
  const page = await openStudio({ width: 390, height: 844 });
  await page.goto(new URL(`/studio/orders/${number}`, page.url()).href);
  await page.getByRole("link", { name: "Return or refund" }).press("Enter");
  await page.getByRole("link", { name: "The carrier returned a parcel" }).press("Enter");
  await page
    .getByRole("radio", { name: "Cancel these items and return sellable units to stock" })
    .check();
  await expect(page.getByRole("radio", { name: "Review refund" })).toHaveCount(0);
  await page.getByRole("button", { name: "Save inspection" }).press("Enter");
  await expect(page.getByRole("heading", { name: "Inspection saved · Parcel 1" })).toBeVisible();
  await settle();
  expect(await stock()).toBe(2);
  expect(await get()).toMatchObject({
    status: "cancelled",
    funding: { paid: { $money: [0, "GBP"] } },
  });
  expect(await staff.call("orders.refunds", { id })).toEqual([]);
  const bills = await staff.call("invoices.about", { source: "shop", sourceId: id });
  expect(bills).toMatchObject([
    { kind: "invoice", gross: { $money: [2000, "GBP"] } },
    { kind: "credit_note", corrects: [bills[0]?.number], gross: { $money: [2000, "GBP"] } },
  ]);
});

async function lateDelivery(kind: "split" | "cancelled" | "restocked" | "renamed") {
  const split = kind === "split" || kind === "renamed";
  const { id, number, line, get, stock } = await cashOrder(split ? kind : "single");
  const parcel = split ? 2 : 1;
  if (kind === "restocked") {
    await staff.call("orders.report", { id, parcel, state: "back", unfit: [] });
    await staff.call("orders.inspect_return", {
      id,
      parcel,
      once: crypto.randomUUID(),
      revision: (await get()).revision,
      from: "carrier",
      things: [{ line: line.id, quantity: 1, restock: true }],
    });
  } else {
    await staff.call("orders.report", { id, parcel, state: "lost" });
    if (split) await staff.call("orders.cancel_parcel", { id, parcel, once: crypto.randomUUID() });
    else await staff.call("orders.cancel", { id });
  }
  await staff.call("orders.report", { id, parcel, state: "delivered" });

  await settle();
  const page = await openStudio(split ? { width: 390, height: 844 } : undefined);
  const url = new URL(`/studio/orders/${number}`, page.url()).href;
  await page.goto(url);
  return { page, id, number, url, get, stock };
}

it("credits goodwill and the rest of a late cash return to the second parcel on the same line", async () => {
  const { page, id, get, stock } = await lateDelivery("split");
  const start = page.getByRole("link", { name: "Return or refund" });
  const buyer = page.getByRole("link", { name: "The customer sent items back" });
  await expect(
    page.getByText("The courier collected payment after these items were cancelled."),
  ).toBeVisible();
  await page.getByRole("button", { name: "I've seen it" }).click();
  await expect(page.getByRole("button", { name: "I've seen it" })).toHaveCount(0);
  await start.press("Enter");
  await buyer.press("Enter");
  await expect(page.getByRole("link", { name: "Parcel 1" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Parcel 2" })).toBeVisible();
  await start.press("Enter");
  await page.getByRole("link", { name: "Refund without a return" }).click();
  await page.getByRole("radio", { name: /Cash · Parcel 2/u }).click();
  await page.getByRole("textbox", { name: "Refund amount" }).fill("5");
  await page.getByRole("button", { name: "Review refund" }).click();
  await page.getByRole("button", { name: "Refund £5.00" }).click();
  await expect(page.getByRole("heading", { name: "Refunds", exact: true })).toBeVisible();
  await settle();
  await page.reload();
  await expect(page.getByRole("link", { name: "Open payment · £5.00" })).toBeVisible();
  expect(await stock()).toBe(0);

  await start.press("Enter");
  await buyer.press("Enter");
  await page.getByRole("link", { name: /Parcel 2/u }).press("Enter");
  await expect(page.getByRole("heading", { name: "Parcel 2" })).toBeVisible();
  const inspection = page.url();
  await page.getByRole("combobox", { name: /Condition .* Wool coat/u }).click();
  await page.getByRole("option", { name: "Good, return to stock" }).click();
  await expect(page.getByText(/Stays with the customer .* Wool coat/u)).toBeVisible();
  await page.getByRole("radio", { name: "Review refund" }).click();
  await page.getByRole("button", { name: "Save inspection" }).press("Enter");
  await expect(page.getByText("£15.00 of £20.00")).toBeVisible();
  await expect(
    page.getByText("The credit note for the late delivery will be £15.00."),
  ).toBeVisible();
  expect(await stock()).toBe(1);
  await page.getByRole("button", { name: "Refund £15.00" }).press("Enter");
  await expect(page.getByRole("heading", { name: "Refunds", exact: true })).toBeVisible();
  await settle();
  await page.reload();
  await expect(page.getByRole("link", { name: "Open payment · £15.00" })).toBeVisible();
  await page.getByRole("button", { name: "What to do with parcel 2" }).click();
  await expect(page.getByRole("menu")).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Correct late delivery" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  const { parcels } = await get();
  const payment = parcels[1]?.latePaymentId;
  expect(payment).toBeTruthy();
  expect(await staff.call("orders.refunds", { id })).toMatchObject([
    { parts: [{ payment, amount: { $money: [500, "GBP"] }, state: "by_hand" }] },
    { parts: [{ payment, amount: { $money: [1500, "GBP"] }, state: "by_hand" }] },
  ]);
  const bills = await staff.call("invoices.about", { source: "shop", sourceId: id });
  expect(bills).toMatchObject([
    { kind: "invoice", gross: { $money: [4000, "GBP"] } },
    { corrects: [bills[0]?.number], gross: { $money: [2000, "GBP"] } },
    { kind: "invoice", gross: { $money: [2000, "GBP"] } },
    { corrects: [bills[2]?.number], gross: { $money: [500, "GBP"] } },
    { corrects: [bills[2]?.number], gross: { $money: [1500, "GBP"] } },
  ]);
  await page.goto(inspection);
  await expect(page.getByText(/This option is no longer available/u)).toBeVisible();
  await start.press("Enter");
  await buyer.press("Enter");
  await expect(page.getByRole("heading", { name: "Parcel 1" })).toBeVisible();
  expect(await stock()).toBe(1);
  await page.getByRole("combobox", { name: /Condition .* Wool coat/u }).click();
  await page.getByRole("option", { name: "Damaged, set aside" }).click();
  await page.getByRole("radio", { name: "Review refund" }).click();
  await page.getByRole("button", { name: "Save inspection" }).press("Enter");
  await expect(page.getByText("£20.00 of £20.00")).toBeVisible();
  await expect(page.getByRole("button", { name: "Refund £20.00" })).toBeVisible();
  expect(await stock()).toBe(1);
});

it("withdraws a late return and its cash receipt when staff correct the delivery", async () => {
  const { page, url, stock } = await lateDelivery("cancelled");
  const start = page.getByRole("link", { name: "Return or refund" });
  await start.click();
  await page.getByRole("link", { name: "Refund without a return" }).click();
  await expect(page.getByRole("radio", { name: /Cash · Parcel 1/u })).toBeChecked();
  await start.click();
  await page.getByRole("link", { name: "The customer sent items back" }).click();
  await expect(page.getByRole("combobox", { name: /Condition .* Wool coat/u })).toBeVisible();
  const inspection = page.url();
  await page.goto(url);
  await page.getByRole("button", { name: "What to do with parcel 1" }).click();
  await page.getByRole("menuitem", { name: "Correct late delivery" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Correct late delivery" })
    .click();
  await expect(page.getByText(/Late delivery reported/u)).toHaveCount(0);
  await expect(start).toHaveCount(0);
  await page.goto(inspection);
  await expect(page.getByText(/This option is no longer available/u)).toBeVisible();
  expect(await stock()).toBe(1);
});

it("keeps a carrier inspection final even if a late collection is reported", async () => {
  const { page, stock } = await lateDelivery("restocked");
  await page.getByRole("link", { name: "Return or refund" }).click();
  await expect(page.getByRole("link", { name: "Refund without a return" })).toBeVisible();
  await expect(page.getByRole("link", { name: "The customer sent items back" })).toHaveCount(0);
  expect(await stock()).toBe(2);
});

it("shows a packer the late delivery without payment details or buyer return controls", async () => {
  const { url } = await lateDelivery("cancelled");
  const invitation = await staff.call("staff.invite", {
    email: "tom@millstreet.example",
    role: "packer",
  });
  const packer = await openBrowser();
  await packer.goto(invitation.url);
  await packer.getByLabel("Your name").fill("Tom");
  await packer.getByLabel("Choose a password").fill("frogs in the pond");
  await packer.getByRole("button", { name: "Get started" }).click();
  await expect(packer.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
  await packer.goto(url);
  await expect(packer.getByText(/Late delivery reported/u)).toBeVisible();
  await expect(packer.getByRole("main")).toContainText(
    "The carrier reported delivery after these items were cancelled.",
  );
  await expect(packer.getByRole("main")).not.toContainText(/£|collected payment/u);
  await expect(packer.getByRole("link", { name: /^Return/u })).toHaveCount(0);
});

it("shows both credit notes for a rounded cash refund after the buyer changes", async () => {
  const { page, id, number } = await lateDelivery("renamed");
  await page.getByRole("link", { name: "Return or refund" }).press("Enter");
  await page.getByRole("link", { name: "Refund without a return" }).click();
  await page.getByRole("radio", { name: /Cash · Parcel 2/u }).click();
  await page.getByRole("textbox", { name: "Refund amount" }).fill("11");
  await page.getByRole("button", { name: "Review refund" }).click();
  const approve = page.getByRole("button", { name: "Refund £11.00" });
  await expect(approve).toBeVisible();
  await expect(page.getByText("This refund creates 2 credit notes.")).toBeVisible();
  await expect(page.getByText("£10.50 including £1.75 tax")).toBeVisible();
  await expect(page.getByText("£0.50 including £0.08 tax")).toBeVisible();
  await approve.press("Enter");
  const refunds = page.getByRole("group", { name: "Refunds", exact: true });
  await expect(refunds).toBeVisible();
  await settle();
  await page.reload();
  const bills = await staff.call("invoices.about", { source: "shop", sourceId: id });
  const [first, , late, coat, rounding] = bills;
  expect(bills).toMatchObject([
    { kind: "invoice", buyer: "Cara Rao" },
    { corrects: [first?.number] },
    { kind: "invoice", buyer: "Cara Ray" },
    { corrects: [late?.number], buyer: "Cara Ray", gross: { $money: [1050, "GBP"] } },
    { corrects: [first?.number], buyer: "Cara Rao", gross: { $money: [50, "GBP"] } },
  ]);
  const notes = [
    `Credit note ${coat?.number} · £10.50 including £1.75 tax`,
    `Credit note ${rounding?.number} · £0.50 including £0.08 tax`,
  ];
  for (const note of notes) await expect(refunds.getByText(note)).toBeVisible();
  await page.getByRole("link", { name: "Cara Ray", exact: true }).press("Enter");
  const history = page.getByRole("list", { name: `Order ${number}`, exact: true });
  await expect(history.getByRole("link", { name: "Items cancelled" })).toBeVisible();
  for (const note of notes) await expect(history.getByText(note)).toBeVisible();
});
