import assert from "node:assert/strict";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect } from "@playwright/test";

import { callStaff } from "../group-enquiry.ts";
import { loseReply } from "../http.ts";
import { acceptInvitation, launch, test } from "../installed-site.ts";

const terms = new URL("../../../../examples/reservations/src/workflows/terms.ts", import.meta.url);
const owner = "--owner=owner@example.com";

test("an owner runs a job and sees a decision through after lost replies", async ({
  createSite,
  browser,
}) => {
  test.setTimeout(180_000);
  const directory = await createSite("activity", "weekend-walks");
  await mkdir(join(directory, "src/workflows"));
  await copyFile(terms, join(directory, "src/workflows/terms.ts"));
  const config = join(directory, "pakshi.config.ts");
  const source = await readFile(config, "utf8");
  const check = 'if (!items.length) throw new Error("No upcoming walk in " + locale);';
  expect(source).toContain(check);
  const report = `await site.email.send({
    to: ["guide@example.com", "desk@example.com"],
    subject: "Walks in " + locale,
    text: "Upcoming: " + items.length,
  });`;
  await writeFile(config, source.replace(check, report));
  await using run = await launch(directory, "--fresh", owner);
  await using page = await browser.newPage();
  await acceptInvitation(page, run.inviteFile);

  await page.getByRole("link", { name: "Activity" }).click();
  await expect(page.getByRole("heading", { name: "Check calendar" })).toBeVisible();
  await expect(page.getByText("United Kingdom Time")).toBeVisible();
  const calendar = page.getByRole("listitem").filter({ hasText: "Check calendar" });
  await calendar.getByRole("button", { name: "Run now" }).click();
  const confirm = page.getByRole("alertdialog");
  await loseReply(page, "/api/jobs/run");
  await confirm.getByRole("button", { name: "Run now" }).click();
  await expect(confirm.getByRole("alert")).toBeVisible();
  await confirm.getByRole("button", { name: "Run now" }).click();
  await expect(page.getByText("Check calendar started")).toBeVisible();
  await expect(page.getByText("No problems")).toBeVisible();
  // The lost reply made the job run twice, and each run sends its own email.
  await expect
    .poll(() => callStaff(run.staff, "email/testInbox", null))
    .toContainEqual({
      to: ["guide@example.com", "desk@example.com"],
      subject: "Walks in fr",
      text: "Upcoming: 0",
    });

  await page.getByRole("link", { name: "Workflows" }).click();
  await page.getByRole("button", { name: "Start", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Reference").fill("bay-1");
  await dialog.getByLabel("Name", { exact: true }).fill("bookingId");
  await dialog.getByLabel("Value").fill("bay-1");
  await loseReply(page, "/workflows");
  await dialog.getByRole("button", { name: "Start", exact: true }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await dialog.getByRole("button", { name: "Start", exact: true }).click();
  await expect(page.getByRole("heading", { name: "bay-1" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Workflow runs" }).getByRole("link")).toHaveCount(
    1,
  );

  await page.getByRole("button", { name: "Send a decision" }).click();
  await dialog.getByLabel("Decision name").fill("staff-decision");
  await dialog.getByLabel("Name", { exact: true }).fill("approved");
  await dialog.getByLabel("Type").selectOption({ label: "Yes or no" });
  await dialog.getByRole("button", { name: "Send decision" }).click();
  await expect(dialog.getByText("Choose yes or no.")).toBeVisible();
  await dialog.getByRole("radio", { name: "Yes" }).click();
  await dialog.getByRole("button", { name: "Send decision" }).click();
  await expect(page.getByText("Decision received by the run")).toBeVisible();
  await expect(page.getByRole("definition").filter({ hasText: "48" }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Send a decision" })).toHaveCount(0);

  // The next run offers the fields that the first one used.
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(dialog.getByLabel("Booking ID", { exact: true })).toHaveValue("");
  await dialog.getByRole("button", { name: "Cancel" }).click();

  // A deleted run takes its details with it, but its reference stays used.
  await page.getByRole("button", { name: "Delete run" }).click();
  await loseReply(page, "/delete");
  await confirm.getByRole("button", { name: "Delete permanently" }).click();
  await expect(confirm.getByRole("alert")).toBeVisible();
  await confirm.getByRole("button", { name: "Delete permanently" }).click();
  await expect(page.getByText("Run deleted")).toBeVisible();
  await expect(page.getByText("No workflow has run yet")).toBeVisible();
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await dialog.getByLabel("Reference").fill("bay-1");
  await dialog.getByLabel("Name", { exact: true }).fill("bookingId");
  await dialog.getByLabel("Value").fill("bay-1");
  await dialog.getByRole("button", { name: "Start", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("one that staff deleted");
  await dialog.getByRole("button", { name: "Cancel" }).click();

  // Emails that failed, one for each language, keep their text and addresses until staff act.
  await callStaff(run.staff, "email/setTestInbox", { available: false });
  await page.getByRole("link", { name: "Jobs", exact: true }).click();
  await calendar.getByRole("button", { name: "Run now" }).click();
  await confirm.getByRole("button", { name: "Run now" }).click();
  const failed = page.getByRole("listitem").filter({ hasText: "The test inbox is unavailable." });
  await expect
    .poll(async () => (await callStaff(run.staff, "jobs/list", {})).failures)
    .toMatchObject([{ status: "retrying" }, { status: "retrying" }]);
  // A local reload empties the queue, so the job fails for good.
  await writeFile(config, (await readFile(config, "utf8")) + "\n");
  const dismiss = failed.getByRole("button", { name: /^Dismiss/ });
  // Reloading the page while the Runtime restarts can leave the browser on its own error page.
  await expect(async () => {
    await page.getByRole("link", { name: "Workflows" }).click();
    await page.getByRole("link", { name: "Jobs", exact: true }).click();
    await expect(dismiss).toHaveCount(2, { timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  // The count was read during the restart, and Studio asks again only once a minute.
  await page.reload();
  const jobs = page.getByRole("link", { name: /^Jobs/ });
  await expect(jobs).toContainText("2 waiting");
  // The count stays in view from any page, however long the navigation is.
  await page.getByRole("link", { name: "Bookings", exact: true }).click();
  await page.setViewportSize({ width: 1280, height: 480 });
  const area = page.getByRole("link", { name: /^Activity/ });
  await expect(area).toBeInViewport({ ratio: 1 });
  // It never covers the link that has the keyboard focus.
  const covered = page.getByRole("link", { name: "Gift cards" });
  await covered.focus();
  const [link, count] = [await covered.boundingBox(), await area.boundingBox()];
  assert(link && count);
  expect(link.y + link.height).toBeLessThanOrEqual(count.y);
  await area.click();
  await dismiss.first().click();
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(dismiss).toHaveCount(2);
  for (const left of [1, 0]) {
    await dismiss.first().click();
    await confirm.getByRole("button", { name: "Dismiss" }).click();
    await expect(dismiss).toHaveCount(left);
  }
  await expect(page.getByText("Failed job deleted").first()).toBeVisible();
  await expect(jobs).not.toContainText("waiting");
  await expect(page.getByText("No problems")).toBeVisible();

  // Studio must not say that all is well when it could not ask.
  await page.route("**/api/jobs/health", (route) => route.fulfill({ status: 500 }));
  await page.reload();
  await expect(page.getByText("This didn't load")).toBeVisible();
  await expect(page.getByText("No problems")).toBeHidden();
});
