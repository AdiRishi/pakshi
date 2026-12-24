import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { expect } from "@playwright/test";

import { acceptInvitation, launch, test } from "../installed-site.ts";
import { verificationEmail } from "../visitor.ts";

test("a rider books a repair, and the shop takes the bike in and sends an estimate", async ({
  createSite,
  browser,
  page,
}) => {
  const cwd = await createSite("bikes", "repair-shop");
  await promisify(execFile)("pnpm", ["check"], { cwd });
  await using run = await launch(cwd, "--fresh", "--built", "--owner=owner@example.com");
  await using owner = await browser.newPage();
  await acceptInvitation(owner, run.inviteFile);
  await owner.getByRole("link", { name: "Services", exact: true }).click();
  await owner.getByRole("link", { name: "New entry" }).click();
  await owner.getByLabel("Name", { exact: true }).fill("Wheel truing");
  await owner.getByLabel("Starting price in pounds").fill("26");
  await owner.getByRole("button", { name: "Review and publish" }).click();
  await owner.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(owner.getByText("Published", { exact: true }).first()).toBeVisible();

  const rider = "rider@example.com";
  await page.goto(run.site);
  await page.getByRole("link", { name: "Book Wheel truing" }).click();
  await page.getByLabel("Email address").fill(rider);
  await page.getByRole("button", { name: "Email me a code" }).click();
  const code = page.getByLabel("Code", { exact: true });
  await code.fill((await verificationEmail(run.staff, rider)).code);
  await code.press("Enter");
  await page.getByLabel("Your bike").fill("Navy touring bike");
  await page.getByRole("textbox", { name: /wrong with it/u }).fill("The front wheel wobbles.");
  await page.getByRole("radio").first().check();
  await page.getByLabel("Phone number").fill("020 7946 0101");
  await page.getByRole("button", { name: "Book this repair" }).click();
  await expect(page.getByText(/Booked in for/u)).toBeVisible();

  await owner.getByRole("link", { name: "Repairs" }).click();
  async function choose(action: string) {
    await owner.getByRole("button", { name: "Actions for Navy touring bike" }).click();
    await owner.getByRole("menuitem", { name: action }).click();
    return owner.getByRole("dialog", { name: action });
  }
  const stages = await choose("Move to a stage");
  await stages.getByLabel("Stage").selectOption("received");
  await stages.getByRole("button", { name: "Move to a stage" }).click();
  await expect(stages).toHaveCount(0);
  const estimate = await choose("Issue an estimate");
  await estimate.getByLabel("What it covers").fill("Standard work");
  await estimate.getByRole("button", { name: "Issue an estimate" }).click();
  await expect(owner.getByText("£26.00")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Your estimate is ready")).toBeVisible();
  await expect(page.getByText(/£26/u)).toBeVisible();
});
