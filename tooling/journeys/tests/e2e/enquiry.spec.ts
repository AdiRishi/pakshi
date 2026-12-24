import { readFile } from "node:fs/promises";

import { expect } from "@playwright/test";

import { publishQuestions, readReceipt } from "../group-enquiry.ts";
import { acceptInvitation, launch, test } from "../installed-site.ts";
import { photo } from "./photo.ts";

test("a visitor sends an enquiry with a photo, and staff sign in to read, export and archive it", async ({
  weekendWalks,
  page,
  browser,
}) => {
  const email = "owner@example.com";
  await using run = await launch(weekendWalks, "--fresh", "--built", `--owner=${email}`);
  await using owner = await browser.newPage();
  const password = await acceptInvitation(owner, run.inviteFile);
  await owner.getByRole("button", { name: "Alex" }).click();
  await owner.getByRole("menuitem", { name: "Sign out" }).click();
  await publishQuestions(run.staff, [
    { id: "call", control: "checkbox", label: "Call me" },
    {
      id: "phone",
      control: "phone",
      label: "Phone",
      step: "Details",
      required: true,
      showWhen: { question: "call", equals: true },
    },
    {
      id: "meetingPoint",
      control: "file",
      label: "Meeting point photo",
      required: true,
      accept: ["image/png"],
      maxBytes: 1024 * 1024,
    },
  ]);

  await page.goto(run.site);
  await page.getByLabel("Contact email").fill("organiser@example.com");
  await page.getByLabel("How many places?").fill("5");
  await page.getByLabel("Preferred date").fill("2032-05-14");
  await page.getByLabel("Call me").check();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Phone").fill("+230 5555 1234");
  const file = { ...(await photo(page, 320)), name: "jetty.png" };
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Meeting point photo" }).click();
  await (await chooser).setFiles(file);
  await expect(page.getByRole("button", { name: `Remove ${file.name}` })).toBeVisible();
  await page.getByRole("button", { name: "Send enquiry" }).click();
  const receipt = await readReceipt(page);

  await owner.getByLabel("Email").fill(email);
  await owner.getByLabel("Password", { exact: true }).fill(password);
  await owner.getByRole("button", { name: "Sign in" }).click();
  await owner.getByRole("link", { name: /^Inbox/ }).click();
  const enquiry = owner
    .getByRole("region", { name: "Requests" })
    .getByRole("link", { name: "organiser@example.com" });
  await enquiry.click();
  const detail = owner.getByRole("article");
  await expect(detail.getByText(receipt, { exact: true })).toBeVisible();
  await expect(detail.getByText("+230 5555 1234")).toBeVisible();
  const downloading = owner.waitForEvent("download");
  await detail.getByRole("link", { name: file.name }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe(file.name);
  expect(await readFile(await download.path())).toEqual(file.buffer);

  const exporting = owner.waitForEvent("download");
  await owner.getByRole("link", { name: "Download requests" }).click();
  expect(await readFile(await (await exporting).path(), "utf8")).toContain(receipt);
  await owner.getByRole("button", { name: "Archive", exact: true }).click();
  await expect(owner.getByText("No requests yet")).toBeVisible();
  await owner.getByRole("radio", { name: "Archived" }).click();
  await expect(enquiry).toBeVisible();
});
