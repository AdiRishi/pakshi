import { readFile } from "node:fs/promises";

import { expect } from "@playwright/test";

import { answers, fillEnquiry, readReceipt, send } from "../group-enquiry.ts";
import { launch, test } from "../installed-site.ts";

test("a site owner can archive and restore a guest enquiry in Studio", async ({
  weekendWalks,
  browser,
  page,
}) => {
  const email = "owner@example.com";
  await using run = await launch(weekendWalks, "--fresh", "--built", `--owner=${email}`);
  const { site, staffURL, inviteFile } = run;
  if (!inviteFile) throw new Error("Missing Studio invitation");
  const invitation = (await readFile(inviteFile, "utf8")).trim();
  const password = crypto.randomUUID();
  await using owner = await browser.newPage();
  await owner.goto(invitation).catch(() => {
    throw new Error("Could not open the Studio invitation.");
  });
  await owner.getByLabel("Your name").fill("Alex");
  expect(owner.url().includes("invite=")).toBe(false);
  await owner.getByLabel("Choose a password").fill(password);
  await owner.getByRole("button", { name: "Create account" }).click();
  await expect(owner.getByText("No requests yet")).toBeVisible();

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
