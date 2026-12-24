import { execFile } from "node:child_process";
import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { expect, type Page } from "@playwright/test";
import * as Schema from "effect/Schema";

import {
  answers,
  callStaff,
  fillEnquiry,
  openEnquiry,
  publishQuestions,
  readReceipt,
  send,
} from "../group-enquiry.ts";
import { authenticatedResponse } from "../http.ts";
import { acceptInvitation, launch, launchDemo, test } from "../installed-site.ts";
import { signInVisitor, verificationEmail } from "../visitor.ts";
import { photo } from "./photo.ts";

const email = "owner@example.com";
const runCommand = promisify(execFile);

/** Staff land on the first page of the navigation, which is the site's own records. */
const openInbox = (owner: Page) => owner.getByRole("link", { name: /^Inbox/ }).click();

test("a site owner can archive and restore a guest enquiry in Studio", async ({
  weekendWalks,
  browser,
  page,
}) => {
  await using run = await launch(weekendWalks, "--fresh", "--built", `--owner=${email}`);
  const { site, staffURL, inviteFile } = run;
  await using owner = await browser.newPage();
  const password = await acceptInvitation(owner, inviteFile);
  await openInbox(owner);
  await expect(owner.getByText("No requests yet")).toBeVisible();

  await fillEnquiry(page, site);
  await send(page);
  const receipt = await readReceipt(page);
  const read = (reader: Page, from: string) =>
    reader.request.post(new URL("api/forms/open", staffURL).href, {
      data: { receipt },
      headers: { Origin: new URL(from).origin },
    });
  expect((await read(page, staffURL)).status()).toBe(401);
  expect((await read(owner, site)).status()).toBe(403);
  expect((await read(owner, staffURL)).status()).toBe(200);

  const enquiry = owner
    .getByRole("region", { name: "Requests" })
    .getByRole("link", { name: answers.email });
  const reference = owner.getByRole("article").getByText(receipt, { exact: true });
  await owner.reload();
  await enquiry.click();
  await expect(reference).toBeVisible();
  await expect(owner.getByRole("article").getByText("5", { exact: true })).toBeVisible();
  const archive = owner.getByRole("button", { name: "Archive", exact: true });
  await owner.context().setOffline(true);
  await archive.click();
  await expect(owner.getByText("Studio couldn't reach the server")).toBeVisible();
  await expect(owner.getByText("Request archived")).toBeHidden();
  await expect(enquiry).toBeVisible();
  await owner.context().setOffline(false);
  await enquiry.click();
  await archive.click();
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
  expect((await read(owner, staffURL)).status()).toBe(401);
  await owner.getByLabel("Password", { exact: true }).fill(password);
  await owner.getByRole("button", { name: "Sign in" }).click();
  await openInbox(owner);
  await enquiry.click();
  await expect(reference).toBeVisible();
});

test("a request says why its email has not arrived while the site keeps trying", async ({
  weekendWalks,
  browser,
  page,
}) => {
  await using run = await launch(weekendWalks, "--fresh", "--built", `--owner=${email}`);
  await callStaff(run.staff, "email/setTestInbox", { available: false });
  await fillEnquiry(page, run.site);
  await send(page);
  const receipt = await readReceipt(page);
  await expect
    .poll(() => openEnquiry(run.staff, receipt))
    .toMatchObject({ notification: { status: "pending", error: expect.any(String) } });
  await using owner = await browser.newPage();
  await acceptInvitation(owner, run.inviteFile);
  await openInbox(owner);
  await owner.getByRole("link", { name: answers.email }).click();
  const enquiry = owner.getByRole("article");
  await expect(enquiry.getByText("Not sent yet. Pakshi keeps trying.")).toBeVisible();
  await expect(enquiry.getByText("The test inbox is unavailable.")).toBeVisible();
});

test("an owner can export a request and erase it without a visitor retry restoring it", async ({
  weekendWalks,
  browser,
  page,
}) => {
  await using run = await launch(weekendWalks, "--fresh", "--built", `--owner=${email}`);
  await using owner = await browser.newPage();
  await acceptInvitation(owner, run.inviteFile);
  await openInbox(owner);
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

test("a shorter period cannot replace one that a colleague chose while staff were confirming", async ({
  weekendWalks,
  browser,
}) => {
  await using run = await launch(weekendWalks, "--fresh", "--built", `--owner=${email}`);
  await using owner = await browser.newPage();
  await acceptInvitation(owner, run.inviteFile);
  await openInbox(owner);
  await owner.getByRole("button", { name: "Keep requests" }).click();
  await owner.getByRole("combobox", { name: "Keep requests" }).selectOption({ label: "30 days" });
  await owner.getByRole("button", { name: "Save", exact: true }).click();
  const confirm = owner.getByRole("button", { name: "Save and delete" });
  await expect(confirm).toBeVisible();

  const form = "group-enquiry";
  await callStaff(run.staff, "forms/setRetention", { form, days: 365, previous: null });
  // Studio reads the period again when staff come back to its tab after ten seconds.
  await owner.clock.setSystemTime(Date.now() + 11_000);
  const [refetched] = await Promise.all([
    owner.waitForResponse("**/api/forms/retention", { timeout: 10_000 }),
    owner.evaluate("window.dispatchEvent(new Event('visibilitychange'))"),
  ]);
  expect(await refetched.json()).toEqual({ days: 365 });

  await confirm.click();
  await expect(
    owner.getByText("Someone changed the retention period", { exact: false }),
  ).toBeVisible();
  expect(await callStaff(run.staff, "forms/retention", { form })).toEqual({ days: 365 });
  await expect(owner.getByRole("combobox", { name: "Keep requests" })).toHaveValue("year");
});

test("only staff can download the original photo attached to a guest enquiry", async ({
  weekendWalks,
  browser,
  page,
}) => {
  await using run = await launch(weekendWalks, "--fresh", "--built", `--owner=${email}`);
  await using owner = await browser.newPage();
  await acceptInvitation(owner, run.inviteFile);
  await openInbox(owner);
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
  const requests = JSON.stringify(await callStaff(run.staff, "forms/inbox", {}));
  expect(requests).toContain(receipt);
  expect(requests).not.toContain(uploadId);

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

test("the demo owner can move a meeting point without changing the French translation", async ({
  createSite,
  page,
  browser,
}) => {
  const cwd = await createSite("demo-club", "weekend-walks");
  await using run = await launchDemo(cwd);
  await page.goto(new URL("/en/walks", run.site).href);
  await expect(page.getByRole("link", { name: "Harbour Loop" })).toBeVisible();
  await expect(page.getByText("Ferry steps", { exact: true })).toBeVisible();

  await using owner = await browser.newPage();
  await acceptInvitation(owner, run.inviteFile);
  await owner.getByRole("link", { name: "Walks", exact: true }).click();
  await owner.getByRole("link", { name: /Harbour Loop/u }).click();
  await owner.getByLabel("Meeting point", { exact: true }).fill("Clock tower gate");
  await owner.getByRole("button", { name: "Review and publish" }).click();
  await owner.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(owner.getByText("Published", { exact: true }).first()).toBeVisible();

  await page.reload();
  await expect(page.getByText("Clock tower gate", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Harbour Loop" }).click();
  await page.getByRole("link", { name: "Français" }).click();
  await expect(page.getByRole("heading", { name: "Boucle du port" })).toBeVisible();
  await expect(page.getByText("Escalier du bac", { exact: true }).first()).toBeVisible();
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
    "**/api/content/save",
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
    "**/api/content/save",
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

test("staff can upload a photo and see why another file is refused", async ({
  weekendWalks,
  page,
}) => {
  await using run = await launch(weekendWalks, "--fresh", "--built", `--owner=${email}`);
  await acceptInvitation(page, run.inviteFile);
  await page.getByRole("link", { name: "Images", exact: true }).click();
  await expect(page.getByText("JPEG, PNG or WebP, up to 8 MB")).toBeVisible();
  const jetty = { ...(await photo(page, 1440)), name: "jetty.png" };
  const drawing = { name: "map.svg", mimeType: "image/svg+xml", buffer: Buffer.from("<svg/>") };
  const damaged = { ...(await photo(page, 320)), name: "damaged.png" };
  damaged.buffer.fill(0, damaged.buffer.indexOf("IDAT") + 4, damaged.buffer.length - 16);
  await page.locator('input[type="file"]').first().setInputFiles([damaged, drawing, jetty]);
  const waiting = page.getByRole("dialog").getByRole("listitem");
  await expect(waiting).toHaveCount(3);
  await expect(waiting.nth(2).locator("img")).toHaveJSProperty("naturalWidth", 1440);
  await waiting.nth(2).getByRole("textbox").fill("The west jetty");
  const upload = page.getByRole("button", { name: "Upload 3 images" });
  // Nothing is lost while the server is out of reach.
  await page.context().setOffline(true);
  await upload.click();
  await expect(page.getByRole("alert")).toContainText("Studio couldn't reach the server");
  await expect(waiting.nth(2).getByRole("textbox")).toHaveValue("The west jetty");
  await page.context().setOffline(false);
  // Files that fail stay behind, and the good one after them is uploaded.
  await page.route("**/api/media/upload", (route) => route.fulfill({ status: 500 }), { times: 1 });
  await upload.click();
  await expect(waiting).toHaveCount(2);
  await expect(waiting.nth(0)).toContainText("couldn't process this image just now");
  await expect(waiting.nth(1)).toContainText("accepts still JPEG, PNG and WebP");
  await page.getByRole("button", { name: "Upload 1 image" }).click();
  await expect(waiting.nth(0)).toContainText("This file is damaged");
  await page.getByRole("button", { name: "Cancel" }).click();
  const tile = page.getByRole("link", { name: "The west jetty" });
  await expect(tile.locator("img")).not.toHaveJSProperty("naturalWidth", 0);
});

test("staff can delete a leader only after the walk that names them has changed", async ({
  weekendWalks,
  page,
}) => {
  await using run = await launch(weekendWalks, "--fresh", "--built", `--owner=${email}`);
  await acceptInvitation(page, run.inviteFile);
  await page.getByRole("link", { name: "Walk leaders", exact: true }).click();
  await page.getByRole("link", { name: "New entry" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Maya Lund");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Draft saved", { exact: true })).toBeVisible();
  const leader = page.url();

  await page.getByRole("link", { name: "Walks", exact: true }).click();
  await page.getByRole("link", { name: "New entry" }).click();
  await page.getByLabel("Title", { exact: true }).fill("Ferry walk");
  await page.getByRole("combobox", { name: "Walk leader, Choose an entry" }).click();
  await page.getByRole("option", { name: /Maya Lund/u }).click();
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Unsaved changes")).toBeHidden();

  await page.goto(leader);
  const remove = async () => {
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Delete entry" }).click();
    await page.getByRole("button", { name: "Delete entry" }).click();
  };
  await remove();
  const refusal = page.getByRole("alertdialog", { name: /be deleted yet/u });
  const walk = page.waitForEvent("popup");
  await refusal.getByRole("link", { name: "Ferry walk" }).click();
  await using editor = await walk;
  await editor.getByRole("button", { name: "Remove Maya Lund" }).click();
  await editor.getByRole("button", { name: "Save draft" }).click();
  await expect(editor.getByText("Draft saved", { exact: true })).toBeVisible();

  await refusal.getByRole("button", { name: "Close" }).click();
  await remove();
  await expect(page.getByText("Entry deleted")).toBeVisible();
  await expect(page.getByText("No entries yet")).toBeVisible();
});

test("tabs with old fields cannot save or publish a newer draft and keep their unsaved work", async ({
  createSite,
  page,
  context,
}) => {
  const cwd = await createSite("framing");
  await using run = await launch(cwd, "--fresh", `--owner=${email}`);
  const password = await acceptInvitation(page, run.inviteFile);
  await expect(page.getByLabel("Search entries")).toBeVisible();
  await using reviewer = await context.newPage();
  await reviewer.goto(page.url());
  await expect(reviewer.getByLabel("Search entries")).toBeVisible();

  const collection = join(cwd, "src/collections/services.ts");
  const source = await readFile(collection, "utf8");
  await writeFile(
    collection,
    source.replace("fields: {", 'fields: { turnaround: text({ label: "Turnaround" }),'),
  );
  await expect(async () => {
    const config = await authenticatedResponse(
      run.staff.post("api/content/config", { data: "null" }),
    );
    expect(await config.text()).toContain('"turnaround"');
  }).toPass({ timeout: 20_000 });
  await using author = await context.newPage();
  await author.goto(page.url());
  await author.getByRole("link", { name: "New entry" }).click();
  await author.getByLabel("Name", { exact: true }).fill("Canvas repairs");
  await author.getByLabel("Starting price in pounds").fill("52");
  await author.getByLabel("Turnaround").fill("Allow three days");
  await author.getByRole("button", { name: "Save draft" }).click();
  await expect(author.getByText("Draft saved", { exact: true })).toBeVisible();

  for (const tab of [page, reviewer]) {
    await tab.getByLabel("Search entries").fill("Canvas");
    await tab.getByRole("link", { name: /Canvas repairs/u }).click();
    await expect(tab.getByLabel("Name", { exact: true })).toHaveValue("Canvas repairs");
    await expect(tab.getByLabel("Turnaround")).toHaveCount(0);
  }
  await reviewer.getByRole("button", { name: "Review and publish" }).click();
  await reviewer.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(reviewer.getByRole("alert").getByRole("link", { name: "Reload" })).toBeVisible();

  const description = page.getByLabel("Description");
  await description.fill("Repair a torn canvas");
  await page.getByRole("button", { name: "Save draft" }).click();
  const reload = page.getByRole("alert").getByRole("link", { name: "Reload" });
  await expect(reload).toBeVisible();
  await expect(page.getByRole("button", { name: "Review and publish" })).toBeDisabled();

  const opened = context.waitForEvent("page");
  await reload.click();
  await using fresh = await opened;
  await expect(fresh.getByLabel("Turnaround")).toHaveValue("Allow three days");
  await expect(fresh.getByText("Not live", { exact: true })).toBeVisible();
  await expect(fresh.getByLabel("Description")).toHaveValue("");
  await expect(description).toHaveValue("Repair a torn canvas");
  await fresh.getByLabel("Turnaround").clear();
  await fresh.getByRole("button", { name: "Save draft" }).click();
  await expect(fresh.getByText("Draft saved", { exact: true })).toBeVisible();
  await fresh.reload();
  await expect(fresh.getByLabel("Turnaround")).toHaveValue("");

  await fresh.getByLabel("Turnaround").fill("Ready on Saturday");
  await writeFile(collection, source);
  await expect(async () => {
    const config = await authenticatedResponse(
      run.staff.post("api/content/config", { data: "null" }),
    );
    expect(await config.text()).not.toContain('"turnaround"');
  }).toPass({ timeout: 20_000 });
  await context.clearCookies();
  await fresh.getByRole("button", { name: "Save draft" }).click();
  await fresh.getByLabel("Password", { exact: true }).fill(password);
  await fresh.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(fresh.getByText("Sign in again to continue")).toBeHidden();
  await fresh.getByRole("button", { name: "Save draft" }).click();
  await expect(fresh.getByRole("alert").getByRole("link", { name: "Reload" })).toBeVisible();
  await expect(fresh.getByLabel("Turnaround")).toHaveValue("Ready on Saturday");
});

const readProposal = Schema.decodeUnknownSync(
  Schema.Struct({
    key: Schema.String,
    expectedVisitorId: Schema.String,
    places: Schema.Int,
    requestedDates: Schema.NonEmptyArray(Schema.String),
  }),
);

test("staff can confirm bookings with different development and built Worker names", async ({
  createSite,
  browser,
}) => {
  const cwd = await createSite("custom-worker", "weekend-walks");
  const config = join(cwd, "cloudflare.config.ts");
  await rename(config, join(cwd, "src/cloudflare.ts"));
  await writeFile(
    config,
    `import { defineConfig } from "cf/config";
     import base from "./src/cloudflare.ts";
     export default defineConfig(({ mode }) => ({
       worker: { ...base.worker, name: "club-" + mode },
     }));`,
  );
  await runCommand("pnpm", ["check"], { cwd });
  for (const flags of [[], ["--built"]] as const) {
    if (flags.length) await writeFile(config, 'throw new Error("Unbuilt change");');
    await using run = await launch(cwd, "--fresh", `--owner=${email}`, ...flags);
    await using owner = await browser.newPage();
    await acceptInvitation(owner, run.inviteFile);
    await using visitor = await browser.newPage();
    await visitor.goto(new URL("/en/request-a-date", run.site).href);
    await signInVisitor(visitor, run.staff, "party@example.com");
    await visitor.getByLabel("How many people are coming?").fill("5");
    await visitor.getByRole("button", { name: "Next month" }).click();
    await visitor.getByRole("grid").getByRole("button").first().click();
    const sending = visitor.waitForRequest(
      (request) => request.method() === "POST" && request.url().endsWith("/api/bookings"),
    );
    await visitor.getByRole("button", { name: "Send request" }).click();
    const [offered] = readProposal((await sending).postDataJSON()).requestedDates;
    await visitor.getByRole("link", { name: "See my bookings" }).click();
    // Staff land on the bookings, so the page was open before this one arrived.
    await owner.reload();
    const booking = owner.getByRole("row").filter({ hasText: "party@example.com" });
    await booking.getByRole("button", { name: "Confirm a date" }).click();
    const dialog = owner.getByRole("dialog", { name: "Confirm a date" });
    await dialog.getByLabel("Date").fill("2099-05-18");
    await dialog.getByRole("button", { name: "Confirm a date" }).click();
    await expect(dialog.getByRole("alert")).toContainText("The group offered");
    await dialog.getByLabel("Date").fill(offered);
    await dialog.getByRole("button", { name: "Confirm a date" }).click();
    await expect(owner.getByText(/^Confirmed for /u)).toBeVisible();
    await expect(dialog).toHaveCount(0);
    await visitor.reload();
    await expect(visitor.getByRole("heading", { name: /^Confirmed for /u })).toBeVisible();
  }
});

test("only the requesting visitor sees the date that wins a concurrent confirmation", async ({
  weekendWalks,
  browser,
  page,
}) => {
  await using run = await launch(weekendWalks, "--fresh", "--built", `--owner=${email}`);
  await using owner = await browser.newPage();
  await acceptInvitation(owner, run.inviteFile);
  const url = new URL("/api/bookings", run.site);
  const visitor = page.request;
  const headers = { Origin: url.origin };
  expect((await visitor.get(url.href)).status()).toBe(401);
  const contact = "party@example.com";
  await page.goto(new URL("/en/request-a-date", run.site).href);
  await signInVisitor(page, run.staff, contact);
  await page.getByLabel("How many people are coming?").fill("5");
  await page.getByRole("button", { name: "Next month" }).click();
  const days = page.getByRole("grid").getByRole("button");
  await days.nth(1).click();
  await days.nth(4).click();
  const sending = page.waitForRequest(
    (request) => request.url() === url.href && request.method() === "POST",
  );
  await page.getByRole("button", { name: "Send request" }).click();
  await page.getByRole("link", { name: "See my bookings" }).click();
  await expect(page.getByRole("heading", { name: "Waiting for confirmation" })).toBeVisible();
  const proposal = readProposal((await sending).postDataJSON());
  await expect(await visitor.post(url.href, { headers, data: proposal })).toBeOK();
  const dates = proposal.requestedDates;
  const path = new URL("api/data/", run.staffURL);
  const call = (operation: string, data: Schema.JsonObject, client = owner.request) =>
    client.post(new URL(operation, path).href, { headers: { Origin: path.origin }, data });
  expect((await call("bookings.list", {}, visitor)).status()).toBe(401);
  const listed = await call("bookings.list", {});
  const { items } = Schema.decodeUnknownSync(
    Schema.Struct({
      items: Schema.Array(
        Schema.Struct({ id: Schema.String, version: Schema.String, contact: Schema.String }),
      ),
    }),
  )(await listed.json());
  expect(items).toMatchObject([{ contact }]);
  const entry = items[0];
  if (!entry) throw new Error("Missing request");
  const confirm = async (date: string) => {
    const response = await call("bookings.run.confirm", {
      id: entry.id,
      version: entry.version,
      key: crypto.randomUUID(),
      input: { date },
    });
    return (await response.json()).status;
  };
  expect(await confirm("2099-05-18")).toBe("refused");
  const { id, version } = entry;
  const forged = { id, version, changes: { confirmedDate: dates[0] } };
  expect(await (await call("bookings.update", forged)).json()).toMatchObject({
    status: "invalid",
    errors: { confirmedDate: "invalid" },
  });
  const decisions = await Promise.all(dates.map(confirm));
  expect(decisions.filter((status) => status === "done")).toHaveLength(1);
  const confirmedDate = dates[decisions.indexOf("done")];
  await page.reload();
  await expect(page.getByRole("heading", { name: /^Confirmed for /u })).toBeVisible();
  expect(await (await visitor.get(url.href)).json()).toMatchObject({
    items: [{ places: 5, requestedDates: dates, confirmedDate }],
  });
});

test("staff can cancel a password reset navigation without losing unsaved edits", async ({
  weekendWalks,
  page,
}) => {
  await using run = await launch(weekendWalks, "--fresh", "--built", `--owner=${email}`);
  await acceptInvitation(page, run.inviteFile);
  await page.getByRole("link", { name: "Walks", exact: true }).click();
  await page.getByRole("link", { name: "New entry" }).click();
  const title = page.getByLabel("Title", { exact: true });
  await title.fill("Clifftop circuit");
  await expect(page.getByText("Unsaved changes")).toBeVisible();
  const editor = page.url();
  const reset = new URL("studio/?access#reset=example", run.staffURL).href;
  const warning = page.waitForEvent("dialog");
  const navigation = page.goto(reset).catch(() => null);
  const prompt = await warning;
  expect(prompt.type()).toBe("beforeunload");
  await prompt.dismiss();
  await navigation;
  await expect(page).toHaveURL(editor);
  await expect(title).toHaveValue("Clifftop circuit");
  await page.goBack();
  await page.getByRole("button", { name: "Keep editing" }).click();
  await expect(page).toHaveURL(editor);
  await expect(title).toHaveValue("Clifftop circuit");
  page.once("dialog", (dialog) => dialog.accept());
  await page.goto(reset);
  await expect(page.getByRole("heading", { name: "Reset your Studio password" })).toBeVisible();
  expect(page.url()).toBe(new URL("studio/", run.staffURL).href);
});

test("a shop can issue a private estimate for a rider's drop-off", async ({
  createSite,
  browser,
  page,
}) => {
  const cwd = await createSite("bikes", "repair-shop");
  await runCommand("pnpm", ["check"], { cwd });
  await using run = await launch(cwd, "--built", "--fresh", `--owner=${email}`);
  await using owner = await browser.newPage();
  await acceptInvitation(owner, run.inviteFile);
  await owner.getByRole("link", { name: "Services", exact: true }).click();
  await owner.getByRole("link", { name: "New entry" }).click();
  await owner.getByLabel("Name", { exact: true }).fill("Wheel truing");
  await owner.getByLabel("Starting price in pounds").fill("26");
  await owner.getByRole("button", { name: "Review and publish" }).click();
  await owner.getByRole("button", { name: "Publish", exact: true }).click();

  async function signIn(visitor: Page, address: string) {
    await visitor.getByLabel("Email address").fill(address);
    await visitor.getByRole("button", { name: "Email me a code" }).click();
    const input = visitor.getByLabel("Code", { exact: true });
    await expect(input).toBeVisible();
    await input.fill((await verificationEmail(run.staff, address)).code);
    await input.press("Enter");
  }

  await expect(owner.getByText("Published", { exact: true }).first()).toBeVisible();
  await page.goto(run.site);
  await page.getByRole("link", { name: "Book Wheel truing" }).click();
  await signIn(page, "rider@example.com");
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
  }
  await choose("Move to a stage");
  const stages = owner.getByRole("dialog", { name: "Move to a stage" });
  await stages.getByLabel("Stage").selectOption("received");
  await stages.getByRole("button", { name: "Move to a stage" }).click();
  await expect(stages).toHaveCount(0);
  const estimate = "Issue an estimate";
  await choose(estimate);
  const dialog = owner.getByRole("dialog", { name: estimate });
  await dialog.getByLabel("What it covers").fill("New frame");
  await dialog.getByRole("button", { name: estimate }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await dialog.getByLabel("What it covers").fill("Standard work");
  await dialog.getByRole("button", { name: estimate }).click();
  await expect(dialog).toHaveCount(0);
  await expect(owner.getByText("£26.00")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Your estimate is ready")).toBeVisible();
  await expect(page.getByText(/£26/u)).toBeVisible();

  await using other = await browser.newPage();
  await other.goto(new URL("/repairs", run.site).href);
  await signIn(other, "second@example.com");
  await expect(other.getByText("You have no repairs yet.")).toBeVisible();
});
