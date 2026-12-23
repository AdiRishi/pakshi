import { readFile } from "node:fs/promises";

import { expect, type Page } from "@playwright/test";

import { answers, fillEnquiry, readReceipt, send } from "../group-enquiry.ts";
import { launch, test } from "../installed-site.ts";

const email = "owner@example.com";

async function acceptInvitation(owner: Page, inviteFile: string | undefined) {
  if (!inviteFile) throw new Error("Missing Studio invitation");
  const invitation = (await readFile(inviteFile, "utf8")).trim();
  const password = crypto.randomUUID();
  await owner.goto(invitation).catch(() => {
    throw new Error("Could not open the Studio invitation.");
  });
  await owner.getByLabel("Your name").fill("Alex");
  expect(owner.url().includes("invite=")).toBe(false);
  await owner.getByLabel("Choose a password").fill(password);
  await owner.getByRole("button", { name: "Create account" }).click();
  await expect(owner.getByText("No requests yet")).toBeVisible();
  return password;
}

test("a site owner can archive and restore a guest enquiry in Studio", async ({
  weekendWalks,
  browser,
  page,
}) => {
  await using run = await launch(weekendWalks, "--fresh", "--built", `--owner=${email}`);
  const { site, staffURL, inviteFile } = run;
  await using owner = await browser.newPage();
  const password = await acceptInvitation(owner, inviteFile);

  await fillEnquiry(page, site);
  await send(page);
  const receipt = await readReceipt(page);
  const submission = new URL(`submissions/${encodeURIComponent(receipt)}`, staffURL);
  expect((await page.request.get(submission.href)).status()).toBe(401);
  const fromSite = await owner.request.get(submission.href, {
    headers: { Origin: new URL(site).origin },
  });
  expect(fromSite.status()).toBe(403);

  const enquiry = owner
    .getByRole("region", { name: "Requests" })
    .getByRole("link", { name: answers.email });
  const reference = owner.getByRole("article").getByText(receipt, { exact: true });
  await owner.reload();
  await enquiry.click();
  await expect(reference).toBeVisible();
  await expect(owner.getByRole("article").getByText("5", { exact: true })).toBeVisible();
  await owner.getByRole("button", { name: "Archive", exact: true }).click();
  await expect(owner.getByText("No requests yet")).toBeVisible();
  await owner.getByRole("radio", { name: "Archived" }).click();
  await expect(enquiry).toBeVisible();
  await owner.reload();
  await enquiry.click();
  await owner.getByRole("button", { name: "Move to inbox" }).click();
  await expect(owner.getByText("Nothing archived")).toBeVisible();

  await owner.getByRole("button", { name: "Alex" }).click();
  await owner.getByRole("menuitem", { name: "Sign out" }).click();
  await owner.getByLabel("Email").fill(email);
  expect((await owner.request.get(submission.href)).status()).toBe(401);
  await owner.getByLabel("Password", { exact: true }).fill(password);
  await owner.getByRole("button", { name: "Sign in" }).click();
  await enquiry.click();
  await expect(reference).toBeVisible();
});

test("previewing a new walk preserves its identity and shared fields when starting a translation", async ({
  weekendWalks,
  page,
  context,
}) => {
  await using run = await launch(weekendWalks, "--fresh", "--built", `--owner=${email}`);
  await acceptInvitation(page, run.inviteFile);
  await page.getByRole("link", { name: "Walks", exact: true }).click();
  await page.getByRole("link", { name: "New entry" }).click();
  await page.getByLabel("Title", { exact: true }).fill("Ferry walk");
  await page.getByLabel("Web address", { exact: true }).fill("ferry-walk");
  const opened = context.waitForEvent("page");
  const save = page.getByRole("button", { name: "Save draft" });
  const review = page.getByRole("button", { name: "Review and publish" });
  const previewButton = page.getByRole("button", { name: "Preview", exact: true });
  const finishPreview = Promise.withResolvers<void>();
  await page.route(
    "**/content/walks",
    async (route) => {
      await finishPreview.promise;
      await route.continue();
    },
    { times: 1 },
  );
  await previewButton.click();
  try {
    await expect(save).toBeDisabled();
    await expect(review).toBeDisabled();
  } finally {
    finishPreview.resolve();
  }
  const preview = await opened;
  await expect(preview.getByRole("heading", { name: "Ferry walk" })).toBeVisible();
  await preview.close();
  await page.getByRole("link", { name: /French/ }).click();
  await expect(page.getByLabel("Web address", { exact: true })).toHaveValue("ferry-walk");
  await page.getByLabel("Title", { exact: true }).fill("Le bac");
  const finishSave = Promise.withResolvers<void>();
  await page.route(
    "**/content/walks",
    async (route) => {
      await finishSave.promise;
      await route.continue();
    },
    { times: 1 },
  );
  await save.click();
  try {
    await expect(previewButton).toBeDisabled();
    await expect(review).toBeDisabled();
    await expect(page.getByLabel("Title", { exact: true })).toBeEditable();
  } finally {
    finishSave.resolve();
  }
  await expect(page.getByText("Draft saved", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: /English/ }).click();
  await expect(page.getByLabel("Title", { exact: true })).toHaveValue("Ferry walk");
});
