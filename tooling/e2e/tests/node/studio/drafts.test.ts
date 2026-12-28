import { expect } from "@playwright/test";
import { it } from "vitest";

import { addJumper, advanceTo, openStudio, staff } from "./school";

async function prepareDraft(productName: string, buyer: string) {
  const page = await openStudio({ width: 390, height: 844 });
  await page.goto(new URL("/studio/orders", page.url()).href);
  await page.getByRole("link", { name: "Draft order" }).click();
  await page.getByRole("combobox", { name: "Add an item" }).click();
  await page.getByRole("option", { name: productName + ", M" }).click();
  await page.getByRole("textbox", { name: "Name", exact: true }).fill(buyer);
  await page.getByRole("textbox", { name: "Email" }).fill(buyer.split(" ")[0] + "@home.example");
  await page.getByRole("combobox", { name: "Delivery" }).click();
  await page.getByRole("option", { name: "Royal Mail" }).click();
  await page.getByRole("textbox", { name: "Street and number" }).fill("1 Mill Street");
  await page.getByRole("textbox", { name: "Town or city" }).fill("Leeds");
  await page.getByRole("textbox", { name: "Postcode" }).fill("LS1 1AA");
  return page;
}

it("finds the reserved draft when the first save reply gets lost", async () => {
  await addJumper("Oxford shirt", 1);
  const page = await prepareDraft("Oxford shirt", "Nora Hill");
  await page.route("**/staff/call", async (route) => {
    if (!route.request().postData()?.includes('"orders.save_draft"')) return route.continue();
    await route.fetch();
    return route.abort("connectionreset");
  });
  await page.getByRole("button", { name: "Save and hold stock" }).click();
  await expect(page.getByRole("link", { name: "Review payment link" })).toBeVisible();
  const { items } = await staff.call("orders.list", {
    show: "drafts",
    search: "Nora",
    limit: 5,
    cursor: null,
  });
  expect(items).toMatchObject([{ buyer: { name: "Nora Hill" } }]);
});

it("keeps the deposit and shows the revised balance after a price change during review", async () => {
  const { product, medium } = await addJumper("Field coat", 3);
  const page = await prepareDraft("Field coat", "Sophie Bell");
  await page.getByRole("radio", { name: /Deposit by link/u }).click();
  await page.getByRole("textbox", { name: "Deposit amount" }).fill("5");
  await page.getByRole("button", { name: "Save and hold stock" }).press("Enter");
  await page.getByRole("link", { name: "Review payment link" }).press("Enter");
  const send = page.getByRole("button", { name: "Send link for £5.00" });
  await expect(send).toBeVisible();
  await staff.call("shop.set_prices", {
    changes: [
      {
        product,
        variant: medium,
        price: { from: { $money: [1800, "GBP"] }, to: { $money: [2200, "GBP"] } },
      },
    ],
  });
  await send.press("Enter");
  await expect(send).not.toBeVisible();
  await page.getByRole("button", { name: "Review again" }).click();
  await expect(page.getByText(/previous total was £21.95.*new total is £25.95/u)).toBeVisible();
  await expect(page.getByText("£20.95", { exact: true })).toBeVisible();
  await send.press("Enter");
  await expect(page.getByRole("heading", { name: "Payment link sent" })).toBeVisible();
  const {
    items: [draft],
  } = await staff.call("orders.list", { show: "drafts", search: "Sophie", cursor: null, limit: 5 });
  expect(await staff.call("orders.draft", { id: draft?.id ?? "" })).toMatchObject({
    state: "submitted",
    quote: { dueNow: { $money: [500, "GBP"] }, dueLater: { $money: [2095, "GBP"] } },
  });
});

it("compares the promised and current stock dates for just the units on preorder", async () => {
  const { medium } = await addJumper("Spring coat", 1);
  const id = crypto.randomUUID();
  await staff.call("stock.expect", {
    id,
    variant: medium,
    day: "2099-03-11",
    units: 2,
    sells: true,
  });
  const page = await prepareDraft("Spring coat", "Julia Reed");
  await page.getByRole("textbox", { name: "Quantity of Spring coat, M" }).fill("3");
  await page.getByRole("button", { name: "Save and hold stock" }).click();
  await expect(page.getByText(/2 of 3 on preorder/u)).toContainText("11 Mar");
  await staff.call("stock.reschedule", {
    id,
    from: "2099-03-11",
    day: "2099-03-17",
    tellBuyers: false,
  });
  await page.getByRole("link", { name: "Review payment link" }).click();
  await expect(page.getByText(/Previously.*2 of 3 on preorder/u)).toContainText("11 Mar");
  await expect(page.getByText(/Now.*2 of 3 on preorder/u)).toContainText("17 Mar");
  await expect(page.getByText("The total is still £57.95.", { exact: false })).toBeVisible();
  await expect(page.getByText("New total")).toHaveCount(0);
});

it("retires an expired payment link before issuing another one on fresh review", async () => {
  await addJumper("Raincoat", 2);
  const page = await prepareDraft("Raincoat", "Cora Ward");
  const save = page.getByRole("button", { name: "Save and hold stock" });
  const review = page.getByRole("link", { name: "Review payment link" });
  const send = page.getByRole("button", { name: "Send link for £21.95" });
  const checkout = page.getByRole("link", { name: "View buyer checkout" });
  const copy = page.getByRole("button", { name: "Copy payment link" });
  await save.click();
  await review.click();
  await send.click();
  const original = await checkout.getAttribute("href");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate(() => navigator.clipboard.writeText("Keep this note"));
  await advanceTo(new Date(Date.now() + 41 * 60_000));
  await copy.click();
  await expect(page.getByText(/The payment link expired/u)).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("Keep this note");
  await expect(checkout).toHaveCount(0);
  await expect(copy).toHaveCount(0);
  await expect(page.getByText("Due today")).toHaveCount(0);
  await page.getByRole("link", { name: "Renew hold" }).press("Enter");
  await save.press("Enter");
  await expect(review).toBeVisible();
  await expect(copy).toHaveCount(0);
  await review.press("Enter");
  await send.press("Enter");
  await expect(checkout).toBeVisible();
  const next = await checkout.getAttribute("href");
  expect(next).not.toBe(original);
  await copy.click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(next);
});

it("opens a cancelled draft from its activity entry even after it leaves the drafts list", async () => {
  await addJumper("Winter cap", 2);
  const page = await prepareDraft("Winter cap", "Tara West");
  await page.getByRole("button", { name: "Save and hold stock" }).click();
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Cancel draft" }).click();
  await page.getByRole("button", { name: "Cancel draft" }).click();
  await expect(page.getByRole("heading", { name: "Draft cancelled" })).toBeVisible();
  await page.goto(new URL("/studio/settings/activity", page.url()).href);
  await page.getByRole("link", { name: /Cancelled draft order/u }).click();
  await page.getByRole("link", { name: "Open it" }).press("Enter");
  await expect(page.getByRole("heading", { name: "Draft cancelled" })).toBeVisible();
  await expect(page.getByText("Tara West", { exact: true })).toBeVisible();
});
