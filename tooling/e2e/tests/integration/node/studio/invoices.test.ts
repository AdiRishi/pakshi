import { expect, type Page } from "@playwright/test";
import { it } from "vitest";

import {
  addJumper,
  invoicePayments,
  messagesOn,
  millStreet,
  openStudio,
  order,
  sell,
  settle,
  staff,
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

it("recovers the same invoice after the correction reply is lost and the page refreshes", async () => {
  const { openInvoice, documents } = await paidLesson();
  const page = await openInvoice();
  await draft(page, "Nora Lind Ltd");
  await page.route("**/staff/call", async (route) => {
    if (!route.request().postData()?.includes('"money.correct_invoice"')) return route.continue();
    await route.fetch();
    return route.abort("connectionreset");
  });
  await issue(page).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toBeVisible();
  await page.unroute("**/staff/call");
  await settle();
  await refocus(page);
  await expect(page.getByText("Replaced", { exact: true })).toBeVisible();
  await issue(page).click();
  await expect(messagesOn(page)).toContainText("MS-0002 is issued");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("MS-0002");
  expect((await documents()).map(({ number }) => number)).toEqual([
    "MS-0001",
    "MSC-0001",
    "MS-0002",
  ]);
});
