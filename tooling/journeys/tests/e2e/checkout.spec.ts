import { expect } from "@playwright/test";

import { acceptInvitation, launchDemo, test } from "../installed-site.ts";
import { signInVisitor } from "../visitor.ts";

test("a listener buys a recording, plays it and keeps a journal", async ({
  weekendWalks,
  page,
  browser,
}) => {
  await using run = await launchDemo(weekendWalks);
  await page.goto(new URL("/en/audio/harbour-loop", run.site).href);
  await page.getByRole("button", { name: "Add to basket for £8" }).click();
  await page.getByRole("button", { name: "Review order" }).click();
  await signInVisitor(page, run.staff, "listener@example.com");
  await page.getByRole("button", { name: "Pay £8" }).click();
  await page.getByRole("button", { name: "Simulate payment" }).click();
  await page.getByRole("link", { name: "Start listening" }).click();
  await page.getByRole("link", { name: "Carry on listening" }).click();
  await page.getByRole("button", { name: "Play Old ferry landing" }).click();
  await expect
    .poll(() => page.evaluate(() => document.querySelector("audio")?.currentTime))
    .toBeGreaterThan(0);
  const visited = page.getByRole("checkbox", { name: /Old ferry landing/u });
  await visited.check();
  await expect(page.getByText("1 of 3 stops visited")).toBeVisible();
  await page.reload();
  await expect(visited).toBeChecked();

  await using owner = await browser.newPage();
  await acceptInvitation(owner, run.inviteFile);
  await owner.getByRole("link", { name: "Access", exact: true }).click();
  const bought = owner.getByRole("row", { name: /listener@example\.com/u });
  await expect(bought).toContainText("Bought");
  await expect(bought).toContainText("Harbour Loop");
});

test("a guest buys postcards that staff hand over, take back and refund", async ({
  weekendWalks,
  page,
  browser,
}) => {
  await using run = await launchDemo(weekendWalks);
  await page.goto(new URL("/en/shop", run.site).href);
  const pack = page.getByRole("button", { name: "Add Postcards from the quay to basket" });
  await pack.click();
  await pack.click();
  await pack.click();
  await page.getByRole("link", { name: "Basket (3)" }).click();
  await page.getByRole("radio", { name: /Ferry steps/u }).check();
  await page.getByLabel("Full name").fill("Asha Rao");
  await page.getByLabel("Email address").fill("asha@example.com");
  await page.getByRole("button", { name: "Review order" }).click();
  await expect(page.getByText("Three or more packs")).toBeVisible();
  await page.getByRole("button", { name: "Pay £15.30" }).click();
  await page.getByRole("button", { name: "Simulate payment" }).click();
  await expect(page.getByRole("heading", { name: "What you ordered" })).toBeVisible();

  await using owner = await browser.newPage();
  await acceptInvitation(owner, run.inviteFile);
  await owner.getByRole("link", { name: "Orders", exact: true }).click();
  await owner.getByRole("link", { name: /Postcards from the quay.*Asha Rao/u }).click();
  await expect(owner.getByRole("heading", { name: "Order 1", exact: true })).toBeVisible();
  await expect(owner.getByRole("link", { name: "asha@example.com" })).toBeVisible();
  const press = (name: string) => owner.getByRole("button", { name }).click();
  await press("Mark as packed");
  const packing = owner.getByRole("dialog", { name: "Pack this order" });
  await packing.getByRole("checkbox", { name: /Postcards from the quay/u }).check();
  await packing.getByRole("button", { name: "Mark as packed" }).click();
  await press("Mark as collected");
  await owner.getByRole("alertdialog").getByRole("button", { name: "Mark as collected" }).click();

  await press("Record a return");
  const returning = owner.getByRole("dialog", { name: "Record a return" });
  for (let packs = 0; packs < 3; packs++)
    await returning.getByRole("button", { name: /^One more/u }).click();
  await returning.getByRole("button", { name: "Record a return" }).click();
  await expect(returning).toHaveCount(0);
  await press("More actions");
  await owner.getByRole("menuitem", { name: "Refund" }).click();
  await press("Refund £15.30");
  await expect(owner.getByRole("heading", { name: "Refund history" })).toBeVisible();
  await page.reload();
  await expect(page.getByText("We've refunded £15.30.")).toBeVisible();
});
