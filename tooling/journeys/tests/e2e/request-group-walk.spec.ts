import { expect, type APIRequestContext, type Page } from "@playwright/test";
import {
  Draft,
  DraftResult,
  Submission,
  SubmissionDetail,
  SubmitInput,
} from "@repo/forms-contract";
import * as Schema from "effect/Schema";

import { launch, test } from "../installed-site.ts";

const answers = { email: "organiser@example.com", places: 5, preferredDate: "2032-05-14" };
const preference = {
  id: "timeOfDay",
  control: "choice",
  label: "When would you like to start?",
  options: ["Morning", "Afternoon"],
  required: true,
};

async function fillEnquiry(page: Page, site: string, email = answers.email) {
  await page.goto(site);
  await expect(page.getByRole("button", { name: "Send enquiry" })).toBeEnabled();
  await page.getByLabel("Contact email").fill(email);
  await page.getByLabel("How many places?").fill("5");
  await page.getByLabel("Preferred date").fill("2032-05-14");
}

async function send(page: Page) {
  const [request] = await Promise.all([
    page.waitForRequest("**/api/group-enquiry", { timeout: 10_000 }),
    page.getByRole("button", { name: "Send enquiry" }).click(),
  ]);
  return Schema.decodeUnknownSync(SubmitInput)(request.postDataJSON());
}

async function readReceipt(page: Page) {
  await expect(page.getByRole("heading", { name: "Request received" })).toBeVisible();
  await expect(page.locator("output")).toHaveText(/\S/u);
  return page.locator("output").innerText();
}

async function inbox(staff: APIRequestContext) {
  const response = await staff.get("/submissions");
  return Schema.decodeUnknownSync(Schema.Array(Submission))(await response.json());
}

async function openEnquiry(staff: APIRequestContext, receipt: string) {
  const response = await staff.get(`/submissions/${receipt}`);
  return Schema.decodeUnknownSync(SubmissionDetail)(await response.json());
}

async function publishPreference(staff: APIRequestContext) {
  const path = "/forms/group-enquiry/draft";
  const response = await staff.get(path);
  const draft = Schema.decodeUnknownSync(Draft)(await response.json());
  const save = await staff.put(path, {
    data: { version: draft.version, questions: [...draft.questions, preference] },
  });
  const saved = Schema.decodeUnknownSync(DraftResult)(await save.json());
  if (saved.status !== "saved") throw new Error(`Couldn't save draft: ${saved.status}`);
  const published = await staff.post("/forms/group-enquiry/publish", {
    data: { version: saved.draft.version },
  });
  expect(await published.json()).toMatchObject({ status: "published" });
}

test("a lost reply survives a question change and failed email delivery", async ({
  weekendWalks,
  page,
  browser,
}) => {
  await using run = await launch(weekendWalks, "--fresh", "--built");
  const { site, staff, staffURL } = run;
  expect(new URL(staffURL).hostname).not.toBe(new URL(site).hostname);
  await staff.put("/test-inbox", { data: { available: false } });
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
  const path = `/submissions/${receipt}`;
  const read = () => openEnquiry(staff, receipt);
  await expect.poll(read, { timeout: 15_000 }).toMatchObject({
    receipt,
    revision: 1,
    answers,
    notification: { status: "failed" },
  });
  expect(await (await staff.get("/test-inbox")).json()).toEqual([]);
  await staff.put("/test-inbox", { data: { available: true } });
  await staff.post(`${path}/retry`);
  await expect.poll(read).toMatchObject({ notification: { status: "sent" } });
  expect(await (await staff.get("/test-inbox")).json()).toMatchObject([
    { receipt, destination: "duty" },
  ]);
  expect((await page.request.get(new URL(path, staffURL).href)).status()).toBe(401);

  await using stranger = await browser.newPage({ baseURL: site });
  await expect(await stranger.request.post("/api/guest")).toBeOK();
  const replay = await stranger.request.post("/api/group-enquiry", {
    data: first,
  });
  expect(await replay.json()).toEqual({ status: "forbidden" });
  expect(await inbox(staff)).toMatchObject([{ receipt, answers }]);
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
    const refused = await run.staff.get(new URL("/submissions", otherRun.staffURL).href, {
      failOnStatusCode: false,
    });
    expect(refused.status()).toBe(401);
  }
});
