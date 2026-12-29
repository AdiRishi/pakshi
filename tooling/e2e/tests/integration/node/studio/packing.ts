import { expect, type Page } from "@playwright/test";

import { openBrowser, openStudio, staff } from "./school";

export const numberOf = async (page: Page) =>
  (await page.getByRole("heading", { level: 1, name: /^Order \d/u }).textContent()) ?? "";

/** The page of the only order that has this product and is still to be sent. */
export async function openOrder(title: string) {
  const asked = { show: "to_send", search: null, cursor: null, limit: 100 } as const;
  const { items } = await staff.call("orders.list", asked);
  const { id = "", number } =
    items.find(({ things }) => things.some((thing) => thing.title === title)) ?? {};
  const page = await openStudio();
  await page.goto(new URL(`/studio/orders/${number}`, page.url()).href);
  return { page, id, name: await numberOf(page) };
}

export const confirmHandover = (page: Page, parcel = 1) =>
  page
    .getByRole("alertdialog")
    .getByRole("button", { name: `Mark parcel ${parcel} as sent` })
    .click();

export async function openPacker(email: string) {
  const { url } = await staff.call("staff.invite", {
    email,
    role: "packer",
  });
  const page = await openBrowser();
  await page.goto(url);
  await page.getByLabel("Your name").fill("Tom");
  await page.getByLabel("Choose a password").fill("frogs in the pond");
  await page.getByRole("button", { name: "Get started" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
  return page;
}
