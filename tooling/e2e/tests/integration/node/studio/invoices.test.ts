import { expect, type Page } from "@playwright/test";
import { it } from "vitest";

import {
  addJumper,
  invoicePayments,
  messagesOn,
  millStreet,
  openBrowser,
  openStudio,
  order,
  sell,
  settle,
  staff,
  startSale,
} from "./school";

it("saves a shop without registration and collects only after staff choose Yes", async () => {
  const page = await openStudio();
  await page.goto(new URL("/studio/settings/invoices", page.url()).href);
  await page.getByRole("combobox", { name: "Country" }).click();
  await page.getByRole("option", { name: "United Kingdom" }).click();
  await page.getByLabel("Street and number").fill("1 Mill Street");
  await page.getByLabel("Town or city").fill("Leeds");
  await page.getByLabel("Postcode").fill("LS1 1AA");
  await page.getByLabel("Legal name").fill("Mill Street Ltd");

  const question = page.getByRole("radiogroup", { name: /United Kingdom/u });
  const save = page.getByRole("button", { name: "Save", exact: true });
  await save.click();
  await expect(question).toHaveAttribute("aria-invalid", "true");
  await expect(question.getByRole("radio", { checked: true })).toHaveCount(0);
  await question.getByRole("radio", { name: "No" }).click();
  await save.click();
  await page.getByRole("button", { name: "Use these numbers" }).click();
  const edit = page.getByRole("link", { name: "Edit", exact: true });
  await edit.click();
  const no = question.getByRole("radio", { name: "No" });
  await expect(no).toBeChecked();
  const read = async () => (await staff.call("invoices.issuers", {})).issuers;
  expect(await read()).toMatchObject([{ collects: [], taxNumber: "" }]);

  await no.press("ArrowLeft");
  await expect(question.getByRole("radio", { name: "Yes" })).toBeChecked();
  await save.click();
  await expect(edit).toBeVisible();
  expect(await read()).toMatchObject([{ collects: millStreet.collects, taxNumber: "" }]);
});

it("leads from an order to its invoice and issuer, and keeps what a colleague saved meanwhile", async () => {
  const save = { issuer: millStreet, next: { invoice: null, credit_note: null } };
  const { id } = await staff.call("invoices.save_issuer", { id: null, ...save });
  const { small } = await addJumper("Invoiced jumper", 5);
  await order([small]);
  const page = await openStudio();
  const asked = { show: "to_send", search: null, cursor: null, limit: 1 } as const;
  const [placed] = (await staff.call("orders.list", asked)).items;
  await page.goto(new URL(`/studio/orders/${placed?.number}`, page.url()).href);
  await page.getByRole("link", { name: "MS-0001" }).click();
  await expect(page.getByText("Ready", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: `Order ${placed?.number}` })).toBeVisible();
  await page.getByRole("link", { name: "See the business today" }).click();
  await page.getByRole("link", { name: "Edit" }).click();
  await page.getByLabel("Text at the end").fill("Thank you.");

  const renamed = { ...millStreet, legalName: "Mill Street Trading Ltd" };
  await staff.call("invoices.save_issuer", { ...save, id, issuer: renamed });
  await page.getByRole("button", { name: "Save" }).click();
  const change = page.getByRole("dialog", { name: "This changed while you were editing" });
  await expect(change).toContainText("Mill Street Trading Ltd");
  await change.getByRole("button", { name: "Go on with my changes" }).click();
  await page.getByRole("button", { name: "Save" }).click();

  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Mill Street Trading Ltd");
  const { issuers } = await staff.call("invoices.issuers", {});
  expect(issuers).toMatchObject([
    { ...renamed, footer: "Thank you.", next: { invoice: { number: "MS-0002" } } },
  ]);
});

async function paidLesson() {
  await invoicePayments();
  const buyer = { name: "Nora Lind", email: "nora@example.com" };
  const payment = await sell({ title: "Piano lesson", amount: 4500, buyer });
  const documents = () => staff.call("invoices.about", { source: "payments", sourceId: payment });
  const [invoice] = await documents();
  if (!invoice) throw new Error("Missing invoice");
  const openInvoice = async () => {
    const page = await openStudio();
    await page.getByRole("heading", { level: 1 }).waitFor();
    await page.clock.install();
    await page.goto(new URL(`/studio/payments/invoices/${invoice.id}`, page.url()).href);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("MS-0001");
    return page;
  };
  return { openInvoice, documents };
}

async function correct(page: Page) {
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Correct it" }).click();
}

async function draft(page: Page, name: string) {
  await correct(page);
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Buyer", { exact: true }).fill(name);
  await dialog.getByLabel("What was wrong?").fill("Missing company name");
}

const issue = (page: Page) => page.getByRole("button", { name: "Issue the new invoice" });

async function refocus(page: Page) {
  await page.clock.fastForward(15_000);
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true })),
  );
}

it.each(["opening", "returning to"])(
  "shows the replacement when %s a correction on an old invoice",
  async (when) => {
    const { openInvoice } = await paidLesson();
    const page = await openInvoice();
    if (when === "returning to") await draft(page, "Lind Music");

    const other = await openInvoice();
    await draft(other, "Nora Lind Ltd");
    await issue(other).click();
    await expect(other.getByRole("heading", { level: 1 })).toHaveText("MS-0002");

    if (when === "opening") await correct(page);
    else await refocus(page);
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("MS-0002");
    await expect(issue(page)).toHaveCount(0);
    await dialog.getByRole("link", { name: /MS-0002/u }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("MS-0002");
    await expect(page.getByRole("region", { name: "As it was issued" })).toContainText(
      "Nora Lind Ltd",
    );
  },
);

/** The first correction arrives, and its answer never does. */
async function loseCorrection(page: Page) {
  await page.route("**/staff/call", async (route) => {
    if (!route.request().postData()?.includes(".correct_invoice")) return route.continue();
    await route.fetch();
    return route.abort("connectionreset");
  });
  await issue(page).click();
  await expect(page.getByRole("dialog")).toContainText("No answer came back");
  await page.unroute("**/staff/call");
  await settle();
}

async function fillCompany(page: Page) {
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Legal name").fill("Lind Music Ltd");
  await dialog.getByLabel("Street and number").fill("8 Dock Street");
  await dialog.getByLabel("Town or city").fill("Leeds");
  await dialog.getByLabel("Postcode").fill("LS10 1JF");
  await dialog.getByLabel("VAT", { exact: true }).fill("GB987654321");
  await dialog.getByLabel("What was wrong?").fill("Her employer pays");
}

const lindMusic = {
  kind: "business",
  name: "Lind Music Ltd",
  place: {
    line1: "8 Dock Street",
    line2: "",
    city: "Leeds",
    region: "",
    postcode: "LS10 1JF",
    country: "GB",
  },
  taxNumber: { name: "VAT", number: "GB987654321" },
  otherNumbers: [],
};

it("bills the employer once when the reply is lost, and keeps the buyer as the contact", async () => {
  const { openInvoice, documents } = await paidLesson();
  const page = await openInvoice();
  await correct(page);
  await page.getByRole("radio", { name: "A company" }).click();
  await fillCompany(page);
  await loseCorrection(page);
  await refocus(page);
  await expect(page.getByText("Replaced", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(messagesOn(page)).toContainText("MS-0002 is issued");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("MS-0002");
  const issued = await documents();
  expect(issued.map(({ number }) => number)).toEqual(["MS-0001", "MSC-0001", "MS-0002"]);
  const { document, sourceId } = await staff.call("invoices.get", { id: issued[2]?.id ?? "" });
  expect(document).toMatchObject({ buyer: lindMusic, gross: 4500, taxes: [{ amount: 750 }] });
  expect((await staff.call("money.payment", { id: sourceId })).buyer).toEqual({
    name: "Nora Lind",
    email: "nora@example.com",
  });
});

it("bills a company for the jumper that the buyer of an order kept", async () => {
  await staff.call("invoices.save_issuer", {
    id: null,
    issuer: millStreet,
    next: { invoice: null, credit_note: null },
  });
  const { small, medium } = await addJumper("Invoiced jumper", 5);
  await order([small, medium]);
  const asked = { show: "to_send", search: null, cursor: null, limit: 1 } as const;
  const id = (await staff.call("orders.list", asked)).items[0]?.id ?? "";
  await staff.call("orders.send", { id, tracking: null });
  const { lines, buyer, address } = await staff.call("orders.get", { order: id });
  const line = lines.find(({ variant }) => variant === medium)?.id ?? "";
  await staff.call("orders.take_back_and_refund", {
    id,
    once: "medium",
    from: "buyer",
    things: [{ line, quantity: 1, restock: true }],
    amount: { $money: [1800, "GBP"] },
  });
  await settle();

  const about = () => staff.call("invoices.about", { source: "shop", sourceId: id });
  const [invoice] = await about();
  const page = await openStudio();
  await page.goto(new URL(`/studio/payments/invoices/${invoice?.id}`, page.url()).href);
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Bill a company" }).click();
  await fillCompany(page);
  await expect(page.getByRole("dialog")).toContainText("the £21.95 that still counts of MS-0001");
  await loseCorrection(page);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("MS-0002");
  const issued = await about();
  expect(issued.map(({ number }) => number)).toEqual([
    "MS-0001",
    "MSC-0001",
    "MSC-0002",
    "MS-0002",
  ]);
  const { document } = await staff.call("invoices.get", { id: issued[3]?.id ?? "" });
  expect(document).toMatchObject({ buyer: lindMusic, gross: 2195 });
  expect(await staff.call("orders.get", { order: id })).toMatchObject({ buyer, address });
});

it("corrects a guest's company from the payment page and credits the replacement", async () => {
  await invoicePayments();
  const buyer = { name: "Nora Lind", email: "nora@example.com" };
  const { id, url } = await startSale({ title: "Voice workshop", amount: 4500, buyer });
  const guest = await openBrowser({ width: 390, height: 844 });
  await guest.goto(url);
  const company = guest.getByRole("group", { name: "Company details" });
  await expect(company).toHaveCount(0);
  await guest.getByRole("checkbox", { name: "I'm buying for a company" }).check();
  await company.getByLabel("Legal name").fill("Lagoon Textiles Ltd");
  await company.getByLabel("Street and number").fill("8 Royal Road");
  await company.getByLabel("Country").selectOption({ label: "Mauritius" });
  await company.getByLabel("BRN").fill("C07012345");
  await company.getByLabel("Town or city").fill("Port Louis");
  await company.getByLabel("VAT").fill("20456789");
  await guest.getByRole("button", { name: "Pay £45.00" }).click();
  await guest.getByRole("button", { name: "Pay", exact: true }).click();
  const documents = () => staff.call("invoices.about", { source: "payments", sourceId: id });
  await expect
    .poll(async () => {
      await settle();
      return documents();
    })
    .toHaveLength(1);
  const [invoice] = await documents();
  if (!invoice) throw new Error("Missing invoice");
  const page = await openStudio();
  await page.goto(new URL(`/studio/payments/invoices/${invoice.id}`, page.url()).href);
  await correct(page);
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Legal name")).toHaveValue("Lagoon Textiles Ltd");
  await expect(dialog.getByLabel("Street and number")).toHaveValue("8 Royal Road");
  await expect(dialog.getByLabel("BRN")).toHaveValue("C07012345");
  await dialog.getByLabel("VAT", { exact: true }).fill("20456790");
  await dialog.getByLabel("What was wrong?").fill("Wrong VAT number");
  await issue(page).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("MS-0002");
  await settle();

  await page.goto(new URL(`/studio/payments/${id}`, page.url()).href);
  await page.getByRole("button", { name: "Refund…" }).click();
  await dialog.getByLabel("How much?").fill("7.50");
  await dialog.getByRole("button", { name: "Refund £7.50" }).click();
  await expect(dialog).toBeHidden();
  await settle();
  const issued = await documents();
  expect(issued.map(({ number }) => number)).toEqual([
    "MS-0001",
    "MSC-0001",
    "MS-0002",
    "MSC-0002",
  ]);
  const credit = await staff.call("invoices.get", { id: issued[3]?.id ?? "" });
  expect(credit.document).toMatchObject({
    gross: 750,
    corrects: [{ number: "MS-0002" }],
    buyer: { name: "Lagoon Textiles Ltd", taxNumber: { name: "VAT", number: "20456790" } },
  });
  expect((await staff.call("money.payment", { id })).buyer).toEqual(buyer);
  await guest.goto(invoice.url);
  await expect(guest.locator("body")).toContainText("20456789");
  await guest.goto(issued[2]?.url ?? "");
  await expect(guest.locator("body")).toContainText("20456790");
});
