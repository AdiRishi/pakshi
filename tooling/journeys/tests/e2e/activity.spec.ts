import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, type Page } from "@playwright/test";

import { callStaff } from "../group-enquiry.ts";
import { acceptInvitation, launch, test } from "../installed-site.ts";

const terms = new URL("../../../../examples/reservations/src/workflows/terms.ts", import.meta.url);
const owner = "--owner=owner@example.com";

/** Delivers the next write but loses its reply, as a dropped connection does. */
async function loseReply(page: Page, path: string) {
  await page.route(
    (url) => url.pathname.endsWith(path),
    async (route) => {
      await route.fetch();
      await route.abort();
    },
    { times: 1 },
  );
}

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
});
