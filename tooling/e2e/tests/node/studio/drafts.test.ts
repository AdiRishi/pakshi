import { expect } from "@playwright/test";
import { it } from "vitest";

import { addJumper, openStudio, staff } from "./school";

it("keeps the deposit and shows the revised balance after a price change during review", async () => {
  const { product, medium } = await addJumper("Field coat", 3);
  const page = await openStudio({ width: 390, height: 844 });
  await page.goto(new URL("/studio/orders", page.url()).href);
  await page.getByRole("link", { name: "Draft order" }).click();
  await page.getByRole("combobox", { name: "Add an item" }).click();
  await page.getByRole("option", { name: /Field coat, M/u }).click();
  await page.getByRole("radio", { name: /Deposit by link/u }).click();
  await page.getByRole("textbox", { name: "Deposit amount" }).fill("5");
  await page.getByRole("textbox", { name: "Name", exact: true }).fill("Sophie Bell");
  await page.getByRole("textbox", { name: "Email" }).fill("sophie@home.example");
  await page.getByRole("combobox", { name: "Delivery" }).click();
  await page.getByRole("option", { name: "Royal Mail" }).click();
  await page.getByRole("textbox", { name: "Street and number" }).fill("1 Mill Street");
  await page.getByRole("textbox", { name: "Town or city" }).fill("Leeds");
  await page.getByRole("textbox", { name: "Postcode" }).fill("LS1 1AA");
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
