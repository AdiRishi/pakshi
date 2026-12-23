import { readFile } from "node:fs/promises";

import { expect, type Page } from "@playwright/test";

import {
  answers,
  fillEnquiry,
  openEnquiry,
  publishQuestions,
  readReceipt,
  send,
} from "../group-enquiry.ts";
import { authenticatedResponse } from "../http.ts";
import { launch, test } from "../installed-site.ts";
import { photo } from "./photo.ts";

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
  // A managed Studio upgrade can precede the project's first Runtime with file questions.
  const detail = await openEnquiry(run.staff, receipt);
  await owner.route(
    submission.href,
    (route) => route.fulfill({ json: { ...detail, attachments: undefined } }),
    { times: 1 },
  );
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

test("an owner can export a request and erase it without a visitor retry restoring it", async ({
  weekendWalks,
  browser,
  page,
}) => {
  await using run = await launch(weekendWalks, "--fresh", "--built", `--owner=${email}`);
  await using owner = await browser.newPage();
  await acceptInvitation(owner, run.inviteFile);
  await fillEnquiry(page, run.site);
  const attempt = await send(page);
  const receipt = await readReceipt(page);
  await owner.reload();

  await owner.getByRole("button", { name: "Keep requests" }).click();
  await owner.getByRole("combobox", { name: "Keep requests" }).selectOption({ label: "30 days" });
  await owner.getByRole("button", { name: "Save", exact: true }).click();
  await owner.getByRole("button", { name: "Save and delete" }).click();
  await expect(owner.getByText("Retention period updated")).toBeVisible();
  await owner.reload();
  await owner.getByRole("button", { name: "Keep requests" }).click();
  await expect(owner.getByRole("combobox", { name: "Keep requests" })).toHaveValue("month");
  await owner.getByRole("button", { name: "Cancel", exact: true }).click();

  async function exportSearch(text: string) {
    const download = owner.waitForEvent("download");
    await owner.getByLabel("Search requests").fill(text);
    await owner.getByRole("link", { name: "Download requests" }).click();
    return readFile(await (await download).path(), "utf8");
  }
  expect(await exportSearch("another@example.com")).not.toContain(answers.email);
  const csv = await exportSearch("");
  expect(csv).toContain(receipt);
  expect(csv).toContain(answers.email);

  await owner
    .getByRole("region", { name: "Requests" })
    .getByRole("link", { name: answers.email })
    .click();
  await owner.getByRole("button", { name: "Delete request", exact: true }).click();
  await owner.getByRole("button", { name: "Delete permanently" }).click();
  await expect(owner.getByText("No requests yet")).toBeVisible();
  const retry = await page.request.post(new URL("/api/group-enquiry", run.site).href, {
    data: attempt,
  });
  expect(await retry.json()).toEqual({ status: "accepted", receipt });
  await owner.reload();
  await expect(owner.getByText("No requests yet")).toBeVisible();
});

test("only staff can download the original photo attached to a guest enquiry", async ({
  weekendWalks,
  browser,
  page,
}) => {
  await using run = await launch(weekendWalks, "--fresh", "--built", `--owner=${email}`);
  await using owner = await browser.newPage();
  await acceptInvitation(owner, run.inviteFile);
  await publishQuestions(run.staff, [
    {
      id: "meetingPoint",
      control: "file",
      label: "Meeting point photo",
      required: true,
      accept: ["image/png"],
      maxBytes: 1024 * 1024,
    },
  ]);

  await fillEnquiry(page, run.site);
  const file = { ...(await photo(page, 320)), name: "Jetée du port.png" };
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Meeting point photo" }).click();
  await (await chooser).setFiles(file);
  await expect(page.getByRole("button", { name: `Remove ${file.name}` })).toBeVisible();
  const attempt = await send(page);
  const receipt = await readReceipt(page);
  const uploadId = attempt.answers.meetingPoint;
  expect(uploadId).toMatch(/\S/u);
  for (const path of ["inbox", "submissions"]) {
    const response = await authenticatedResponse(run.staff.get(path));
    const list = await response.text();
    expect(list).toContain(receipt);
    expect(list).not.toContain(uploadId);
  }

  await owner.reload();
  await owner
    .getByRole("region", { name: "Requests" })
    .getByRole("link", { name: answers.email })
    .click();
  const detail = owner.getByRole("article");
  await expect(detail.getByText(receipt, { exact: true })).toBeVisible();
  const downloading = owner.waitForEvent("download");
  await detail.getByRole("link", { name: file.name }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe(file.name);
  expect(await readFile(await download.path())).toEqual(file.buffer);
  expect((await page.request.get(download.url())).status()).toBe(401);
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
