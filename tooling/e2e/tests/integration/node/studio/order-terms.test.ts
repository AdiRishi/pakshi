import { expect } from "@playwright/test";
import { it } from "vitest";

import { openStudio, staff } from "./school";

it("keeps a colleague's deposit until staff review it, and accepts fractional percentages", async () => {
  const page = await openStudio();
  await page.goto(new URL("/studio/settings/ways", page.url()).href);
  const rate = page.getByRole("textbox", { name: "Deposit" });
  const save = page.getByRole("button", { name: "Save", exact: true });
  await rate.fill("12.35");
  await staff.call("ways_to_pay.save_deposit", { from: null, rate: 2500 });
  await save.click();
  await expect(page.getByText(/Buyers pay 25% at checkout/u)).toBeVisible();
  await expect(rate).toHaveValue("12.35");
  await save.click();
  await expect(page.getByText(/Buyers pay 12.35% at checkout/u)).toBeVisible();
  await rate.clear();
  await save.click();
  await expect(page.getByText("Buyers pay in full at checkout.")).toBeVisible();
});
