import { expect } from "@playwright/test";
import type { Question } from "@repo/forms-contract";

import {
  answers,
  callStaff,
  fillEnquiry,
  inbox,
  openEnquiry,
  preference,
  publishPreference,
  publishQuestions,
  readReceipt,
  send,
} from "../group-enquiry.ts";
import { launch, test } from "../installed-site.ts";
import { photo } from "./photo.ts";

test("a lost reply survives a question change and failed email delivery", async ({
  weekendWalks,
  page,
  browser,
}) => {
  await using run = await launch(weekendWalks, "--fresh", "--built");
  const { site, staff, staffURL } = run;
  expect(new URL(staffURL).hostname).not.toBe(new URL(site).hostname);
  await callStaff(staff, "email/setTestInbox", { available: false });
  await fillEnquiry(page, site);
  let dropped: unknown;
  await page.route(
    "**/api/group-enquiry",
    async (route) => {
      dropped = await (await route.fetch()).json();
      await route.abort();
    },
    { times: 1 },
  );
  const first = await send(page);
  const retry = page.getByRole("button", { name: "Retry enquiry" });
  await expect(retry).toBeVisible();

  await publishPreference(staff);
  await retry.click();
  const receipt = await readReceipt(page);
  expect(dropped).toEqual({ status: "accepted", receipt });
  const read = () => openEnquiry(staff, receipt);
  await expect.poll(read).toMatchObject({
    receipt,
    revision: 1,
    answers,
    notification: { status: "pending", error: "The test inbox is unavailable." },
  });
  expect(await callStaff(staff, "email/testInbox", null)).toEqual([]);
  await callStaff(staff, "email/setTestInbox", { available: true });
  // The queue waits before it tries the first email again, so a later enquiry overtakes it.
  const later = await page.request.post(new URL("/api/group-enquiry", site).href, {
    data: {
      revision: 2,
      idempotencyKey: crypto.randomUUID(),
      answers: { ...answers, timeOfDay: "Morning" },
    },
  });
  const next: { receipt: string } = await later.json();
  await expect
    .poll(() => callStaff(staff, "email/testInbox", null))
    .toContainEqual(
      expect.objectContaining({
        to: "duty@example.com",
        text: expect.stringContaining(next.receipt),
      }),
    );
  const visitor = await page.request.post(new URL("/api/forms/open", staffURL).href, {
    data: { receipt },
    headers: { Origin: new URL(staffURL).origin },
  });
  expect(visitor.status()).toBe(401);

  await using stranger = await browser.newPage({ baseURL: site });
  await expect(await stranger.request.post("/api/guest")).toBeOK();
  const replay = await stranger.request.post("/api/group-enquiry", {
    data: first,
  });
  expect(await replay.json()).toEqual({ status: "forbidden" });
  expect(await inbox(staff)).toMatchObject([{ receipt: next.receipt }, { receipt, answers }]);
});

test("an open form needs review after publication and the edits survive a restart", async ({
  weekendWalks,
  page,
  browser,
}) => {
  let original: string;
  {
    await using run = await launch(weekendWalks, "--built");
    await using visitor = await browser.newPage();
    await fillEnquiry(visitor, run.site);
    await send(visitor);
    original = await readReceipt(visitor);
    await fillEnquiry(page, run.site, "second@example.com");
    await publishPreference(run.staff);
    const stale = await send(page);
    await expect(page.getByLabel("Contact email")).toHaveValue("second@example.com");
    await page.getByLabel(preference.label).selectOption("Morning");
    expect(await inbox(run.staff)).toMatchObject([{ receipt: original }]);
    const revised = await send(page);
    expect(revised.idempotencyKey).not.toBe(stale.idempotencyKey);
    const receipt = await readReceipt(page);
    expect(await openEnquiry(run.staff, receipt)).toMatchObject({
      revision: 2,
      answers: { ...answers, email: "second@example.com", timeOfDay: "Morning" },
    });
  }
  await using restarted = await launch(weekendWalks, "--built");
  await page.goto(restarted.site);
  await expect(page.getByLabel(preference.label)).toBeVisible();
  expect(await openEnquiry(restarted.staff, original)).toMatchObject({
    revision: 1,
    answers,
    questions: [{ id: "email" }, { id: "places" }, { id: "preferredDate" }],
  });
});

test("a guest can resend all eight attachments after the questions change", async ({
  weekendWalks,
  page,
}) => {
  await using run = await launch(weekendWalks, "--fresh", "--built");
  const questions: Question[] = Array.from({ length: 8 }, (_, i) => ({
    id: `photo${i}`,
    label: `Walk photo ${i + 1}`,
    control: "file",
    required: true,
    accept: ["image/png"],
    maxBytes: 1024 * 1024,
  }));
  await publishQuestions(run.staff, questions);
  await fillEnquiry(page, run.site);
  const image = await photo(page, 320);
  for (const { id, label } of questions) {
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: label }).click();
    await (await chooser).setFiles({ ...image, name: `${id}.png` });
  }
  await page.route(
    "**/api/group-enquiry",
    async (route) => {
      await publishPreference(run.staff);
      await route.continue();
    },
    { times: 1 },
  );
  await send(page);
  await page.getByLabel(preference.label).selectOption("Morning");
  await send(page);
  const saved = await openEnquiry(run.staff, await readReceipt(page));
  expect(saved.answers.timeOfDay).toBe("Morning");
  for (const { id } of questions) expect(saved.attachments[id]?.filename).toBe(`${id}.png`);
});

test("a site without notifications can accept a group enquiry", async ({ quietWalks, page }) => {
  await using run = await launch(quietWalks, "--fresh");
  await fillEnquiry(page, run.site);
  await send(page);
  const receipt = await readReceipt(page);
  expect(await openEnquiry(run.staff, receipt)).toMatchObject({
    answers,
    notification: null,
  });
});

test("simultaneous runs keep submissions and staff credentials separate", async ({
  weekendWalks,
  quietWalks,
  page,
}) => {
  await using first = await launch(weekendWalks, "--fresh", "--built");
  await using second = await launch(quietWalks, "--fresh", "--built");
  const idempotencyKey = crypto.randomUUID();
  for (const [run, email] of [
    [first, "first@example.com"],
    [second, "second@example.com"],
  ] as const) {
    await expect(await page.request.post(new URL("/api/guest", run.site).href)).toBeOK();
    const result = await page.request.post(new URL("/api/group-enquiry", run.site).href, {
      data: { revision: 1, idempotencyKey, answers: { ...answers, email } },
    });
    expect(await result.json()).toMatchObject({ status: "accepted" });
  }
  const retry = await page.request.post(new URL("/api/group-enquiry", first.site).href, {
    data: { revision: 1, idempotencyKey, answers: { ...answers, email: "first@example.com" } },
  });
  expect(await retry.json()).toMatchObject({ status: "accepted" });
  expect(await inbox(first.staff)).toMatchObject([{ answers: { email: "first@example.com" } }]);
  expect(await inbox(second.staff)).toMatchObject([{ answers: { email: "second@example.com" } }]);
  for (const [run, otherRun] of [
    [first, second],
    [second, first],
  ] as const) {
    const refused = await run.staff.post(new URL("/api/forms/inbox", otherRun.staffURL).href, {
      data: {},
      failOnStatusCode: false,
    });
    expect(refused.status()).toBe(401);
  }
});
