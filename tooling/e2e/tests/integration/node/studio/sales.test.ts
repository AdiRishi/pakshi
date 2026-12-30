import { expect } from "@playwright/test";
import { it } from "vitest";

import { addJumper, openPage, openStudio, order, stepTo } from "./school";

it("shows the sale in today's report and exports the orders", async () => {
  const noon = new Date("2027-03-15T12:00:00Z");
  await stepTo(noon);
  const { small } = await addJumper("Mitten", 3);
  await order([small, small]);
  const page = await openStudio();
  await page.clock.setFixedTime(noon);
  await openPage(page, "Orders");
  await page.getByRole("link", { name: "Sales" }).click();
  const best = page.getByRole("table", { name: "What sold best" });
  await expect(best.getByRole("row", { name: /^Mitten, S/u })).toBeVisible();
  await expect(page.getByRole("img", { name: "Sales after refunds" })).toBeVisible();

  const days = page.getByRole("table", { name: "Daily activity" });
  const receipt = days.getByRole("link", { name: /15 Mar/u });
  await receipt.press("Enter");
  const period = page.locator("#period");
  await expect(period).toBeFocused();
  await expect(page.getByRole("link", { name: "View this period" })).toBeVisible();

  const release = Promise.withResolvers<void>();
  await page.route("**/staff/call", async (route) => {
    await release.promise;
    await route.continue();
  });
  const rupees = page.getByRole("option", { name: "MUR" });
  try {
    await page.getByRole("link", { name: "Filter by customer" }).click();
    await expect(page.getByRole("link", { name: "All customers" })).toBeVisible();
    await page.getByRole("combobox", { name: "Currency" }).click();
    await expect(rupees).toBeVisible();
  } finally {
    release.resolve();
  }
  await expect(period).toBeVisible();
  await rupees.click();
  await expect(page.getByText("No sales activity in this period")).toBeVisible();
  await page.getByRole("combobox", { name: "Currency" }).click();
  await page.getByRole("option", { name: "GBP" }).click();
  await expect(best).toBeVisible();
  const choose = async (time: string) => {
    await page.getByRole("combobox", { name: "When" }).click();
    await page.getByRole("option", { name: time }).click();
  };
  await choose("Last month");
  await expect(page.getByText("No sales activity in this period")).toBeVisible();
  await choose("Today");
  await expect(best.getByRole("row", { name: /^Mitten, S/u })).toBeVisible();
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download the orders" }).click();
  expect((await downloading).suggestedFilename()).toMatch(/^orders-.*\.csv$/u);
});
