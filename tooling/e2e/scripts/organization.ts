import { expect, type Page } from "@playwright/test";

export async function createOrganization(page: Page, name: string) {
  await page.getByRole("button", { name: "New organization" }).click();
  await page.getByRole("dialog").getByLabel("Name").fill(name);
  await page.getByRole("button", { name: "Create organization" }).click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
}
