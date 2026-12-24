import { copyFile, mkdir } from "node:fs/promises";
import { join } from "node:path";

import { expect } from "@playwright/test";

import { acceptInvitation, launchDemo, test } from "../installed-site.ts";

const terms = new URL("../../../../examples/reservations/src/workflows/terms.ts", import.meta.url);

test("an owner runs a scheduled job, then starts a workflow and sends it a decision", async ({
  createSite,
  page,
}) => {
  const cwd = await createSite("activity", "weekend-walks");
  await mkdir(join(cwd, "src/workflows"));
  await copyFile(terms, join(cwd, "src/workflows/terms.ts"));
  await using run = await launchDemo(cwd);
  await acceptInvitation(page, run.inviteFile);

  await page.getByRole("link", { name: "Activity" }).click();
  const calendar = page.getByRole("listitem").filter({ hasText: "Check calendar" });
  await calendar.getByRole("button", { name: "Run now" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Run now" }).click();
  await expect(page.getByText("Check calendar started")).toBeVisible();
  await expect(page.getByText("No problems")).toBeVisible();

  await page.getByRole("link", { name: "Workflows" }).click();
  await page.getByRole("button", { name: "Start", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Reference").fill("bay-1");
  await dialog.getByLabel("Name", { exact: true }).fill("bookingId");
  await dialog.getByLabel("Value").fill("bay-1");
  await dialog.getByRole("button", { name: "Start", exact: true }).click();
  await expect(page.getByRole("heading", { name: "bay-1" })).toBeVisible();
  await page.getByRole("button", { name: "Send a decision" }).click();
  await dialog.getByLabel("Decision name").fill("staff-decision");
  await dialog.getByLabel("Name", { exact: true }).fill("approved");
  await dialog.getByLabel("Type").selectOption({ label: "Yes or no" });
  await dialog.getByRole("radio", { name: "Yes" }).click();
  await dialog.getByRole("button", { name: "Send decision" }).click();
  await expect(page.getByText("Decision received by the run")).toBeVisible();
  await expect(page.getByRole("definition").filter({ hasText: "48" }).first()).toBeVisible();
});
