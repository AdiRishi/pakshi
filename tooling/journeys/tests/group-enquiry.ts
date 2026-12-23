import { expect, type APIRequestContext, type APIResponse, type Page } from "@playwright/test";
import {
  Draft,
  DraftResult,
  PublishResult,
  Submission,
  SubmissionDetail,
  SubmitInput,
} from "@repo/forms-contract";
import * as Schema from "effect/Schema";

export const answers = { email: "organiser@example.com", places: 5, preferredDate: "2032-05-14" };
export const preference = {
  id: "timeOfDay",
  control: "choice",
  label: "When would you like to start?",
  options: ["Morning", "Afternoon"],
  required: true,
};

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

export async function authenticatedResponse(pending: Promise<APIResponse>) {
  // Playwright includes request headers in connection errors.
  const response = await pending.catch(() => {
    throw new Error("Could not complete the authenticated request.");
  });
  if (!response.ok()) throw new Error(`${response.url()} returned ${response.status()}`);
  return response;
}

export async function inbox(staff: APIRequestContext) {
  const response = await authenticatedResponse(staff.get("submissions"));
  return Schema.decodeUnknownSync(Schema.Array(Submission))(await response.json());
}

export async function openEnquiry(staff: APIRequestContext, receipt: string) {
  const response = await authenticatedResponse(
    staff.get(`submissions/${encodeURIComponent(receipt)}`),
  );
  return Schema.decodeUnknownSync(SubmissionDetail)(await response.json());
}

export async function publishPreference(staff: APIRequestContext) {
  const path = "forms/group-enquiry/draft";
  const response = await authenticatedResponse(staff.get(path));
  const draft = Schema.decodeUnknownSync(Draft)(await response.json());
  const save = await authenticatedResponse(
    staff.put(path, {
      data: {
        version: draft.version,
        questions: [...draft.questions.filter(({ id }) => id !== preference.id), preference],
      },
    }),
  );
  const saved = Schema.decodeUnknownSync(DraftResult)(await save.json());
  if (saved.status !== "saved") throw new Error(`Couldn't save draft: ${saved.status}`);
  const published = await authenticatedResponse(
    staff.post("forms/group-enquiry/publish", {
      data: { version: saved.draft.version },
    }),
  );
  const result = Schema.decodeUnknownSync(PublishResult)(await published.json());
  if (result.status !== "published") throw new Error(`Couldn't publish draft: ${result.status}`);
  return result.form;
}
