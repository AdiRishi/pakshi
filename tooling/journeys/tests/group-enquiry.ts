import { expect, type APIRequestContext, type Page } from "@playwright/test";
import {
  Draft,
  DraftResult,
  InboxPage,
  PublishResult,
  type Question,
  SubmissionDetail,
  SubmitInput,
} from "@repo/forms-contract";
import * as Schema from "effect/Schema";

import { authenticatedResponse } from "./http.ts";

export const answers = { email: "organiser@example.com", places: 5, preferredDate: "2032-05-14" };
export const preference = {
  id: "timeOfDay",
  control: "choice",
  label: "When would you like to start?",
  options: ["Morning", "Afternoon"],
  required: true,
} satisfies Question;

export async function fillEnquiry(page: Page, site: string, email = answers.email) {
  await page.goto(site);
  await expect(page.getByRole("button", { name: "Send enquiry" })).toBeEnabled();
  await page.getByLabel("Contact email").fill(email);
  await page.getByLabel("How many places?").fill("5");
  await page.getByLabel("Preferred date").fill("2032-05-14");
}

export async function send(page: Page) {
  const [request] = await Promise.all([
    page.waitForRequest("**/api/group-enquiry", { timeout: 10_000 }),
    page.getByRole("button", { name: "Send enquiry" }).click(),
  ]);
  return Schema.decodeUnknownSync(SubmitInput)(request.postDataJSON());
}

export async function readReceipt(page: Page) {
  await expect(page.getByRole("heading", { name: "Request received" })).toBeVisible();
  await expect(page.locator("output")).toHaveText(/\S/u);
  return page.locator("output").innerText();
}

type StaffInput = NonNullable<Parameters<APIRequestContext["post"]>[1]>["data"];

/** Calls a staff operation of a module with the operator's credential. */
export async function callStaff(staff: APIRequestContext, operation: string, data: StaffInput) {
  const options = { data: JSON.stringify(data), headers: { "Content-Type": "application/json" } };
  const response = await authenticatedResponse(staff.post("api/" + operation, options));
  return response.json();
}

export async function inbox(staff: APIRequestContext) {
  const page = await callStaff(staff, "forms/inbox", { status: "all" });
  return Schema.decodeUnknownSync(InboxPage)(page).items;
}

export async function openEnquiry(staff: APIRequestContext, receipt: string) {
  const submission = await callStaff(staff, "forms/open", { receipt });
  return Schema.decodeUnknownSync(SubmissionDetail)(submission);
}

export function publishPreference(staff: APIRequestContext) {
  return publishQuestions(staff, [preference]);
}

export async function publishQuestions(staff: APIRequestContext, additions: readonly Question[]) {
  const form = "group-enquiry";
  const draft = Schema.decodeUnknownSync(Draft)(await callStaff(staff, "forms/draft", { form }));
  const questions = [
    ...draft.questions.filter(({ id }) => !additions.some((q) => q.id === id)),
    ...additions,
  ];
  const saved = Schema.decodeUnknownSync(DraftResult)(
    await callStaff(staff, "forms/saveDraft", { form, version: draft.version, questions }),
  );
  if (saved.status !== "saved") throw new Error(`Couldn't save draft: ${saved.status}`);
  const { version } = saved.draft;
  const result = Schema.decodeUnknownSync(PublishResult)(
    await callStaff(staff, "forms/publish", { form, version }),
  );
  if (result.status !== "published") throw new Error(`Couldn't publish draft: ${result.status}`);
  return result.form;
}
