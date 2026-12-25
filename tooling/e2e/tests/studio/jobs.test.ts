import { expect } from "@playwright/test";
import { it } from "vitest";

import {
  advanceTo,
  emails,
  openBrowser,
  openStudio,
  sendEnquiry,
  settle,
  staff,
  visit,
} from "./school";

const phone = { width: 390, height: 844 };
/** One green pixel, which is a picture like any other. */
const picture = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkqLf/DwAD5gHyMHhfVQAAAABJRU5ErkJggg==",
  "base64",
);

/** In the site's time zone, as a browser's own input for a day and a time takes it. */
function tomorrowAt(time: string) {
  const day = new Date(Date.now() + 86_400_000).toLocaleDateString("sv-SE", {
    timeZone: "Europe/London",
  });
  return `${day}T${time}`;
}

it("changes the headline of the homepage", async () => {
  const page = await openStudio();
  await page.getByRole("link", { name: "Homepage" }).first().click();
  await page.getByLabel("Headline").fill("Come and see our school");
  await page.getByRole("button", { name: "Publish" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Publish" }).click();
  await expect(page.getByText("It's online")).toBeVisible();
  expect(await visit("/")).toContain("Come and see our school");
});

it("plans an article with a picture for tomorrow at six, on a phone", async () => {
  const page = await openStudio(phone);
  await page.getByRole("button", { name: "Menu" }).click();
  await page.getByRole("link", { name: "News" }).click();
  await page.getByRole("link", { name: "New", exact: true }).click();
  await page.getByLabel("Title", { exact: true }).fill("The pond has frogs again");

  await page.getByRole("button", { name: "Plan" }).click();
  const plan = page.getByRole("dialog");
  await plan.getByLabel("Day and time").fill(tomorrowAt("06:00"));
  await plan.getByRole("button", { name: /^Publish/u }).click();
  // It says what is missing, and where.
  await expect(page.getByText("2 things are missing")).toBeVisible();
  await expect(page.getByText("This is still missing.")).toHaveCount(2);

  await page.setInputFiles("input[type=file] >> nth=0", {
    name: "frog.png",
    mimeType: "image/png",
    buffer: picture,
  });
  await page.getByLabel("What the picture shows").fill("A frog on a stone");
  await page.getByRole("textbox", { name: "Body" }).fill("Year 2 counted eleven of them.");
  await page.getByRole("button", { name: "Plan" }).click();
  await plan.getByLabel("Day and time").fill(tomorrowAt("06:00"));
  await plan.getByRole("button", { name: /^Publish/u }).click();
  await expect(page.getByText(/This goes online in English: Tomorrow, 06:00/u)).toBeVisible();

  expect(await visit("/")).not.toContain("frogs");
  await advanceTo(new Date(Date.now() + 2 * 86_400_000));
  await settle();
  expect(await visit("/news/the-pond-has-frogs-again")).toContain("eleven of them");
});

it("confirms a booking on one of the days that the family offered", async () => {
  await staff.call("records.create", {
    collection: "visits",
    id: crypto.randomUUID(),
    values: {
      family: "The Okafors",
      email: "ada.okafor@example.com",
      children: 2,
      status: "Waiting",
      days: ["2027-03-01", "2027-03-04"].map((day) => ({ id: crypto.randomUUID(), day })),
    },
  });
  const page = await openStudio();
  await page.getByRole("link", { name: "School visits" }).first().click();
  await page.getByRole("link", { name: "The Okafors" }).click();
  await page.getByRole("button", { name: "Confirm a day" }).click();
  // The question stands beside what the family wrote.
  await expect(page.getByText("ada.okafor@example.com")).toBeVisible();
  const question = page.getByRole("form", { name: "Confirm a day" });
  await question.getByRole("button", { name: "Thu, 4 Mar" }).click();
  await question.getByRole("button", { name: "Confirm a day" }).click();
  await expect(page.getByText("The Okafors are coming on 2027-03-04")).toBeVisible();
  await expect(page.getByText("Confirmed", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Confirm a day" })).toBeHidden();
});

it("answers a message with the person's own email program", async () => {
  await sendEnquiry({
    name: "Hannah Weiss",
    email: "hannah.weiss@example.com",
    message: "Is there a place in the pottery club?",
  });
  const page = await openStudio();
  await page.getByRole("link", { name: /Enquiries/u }).click();
  await page.getByRole("link", { name: "Hannah Weiss" }).click();
  const answer = page.getByRole("link", { name: "Answer by email" });
  await expect(answer).toHaveAttribute("href", /^mailto:hannah\.weiss%40example\.com\?/u);
  await page.getByRole("button", { name: "Mark as dealt with" }).click();
  await expect(page.getByText(/Developer dealt with this/u)).toBeVisible();
  await page.getByRole("link", { name: "Today" }).first().click();
  await expect(page.getByRole("link", { name: /Enquiries/u })).toBeHidden();
});

it("invites a colleague who only looks after what comes in", async () => {
  const owner = await openStudio();
  await owner.getByRole("link", { name: "Team" }).click();
  await owner.getByRole("button", { name: "Invite someone" }).click();
  await owner.getByLabel("Their email address").fill("sam@millstreet.example");
  await owner.getByRole("radio", { name: /^Helper/u }).click();
  await owner.getByRole("button", { name: "Invite", exact: true }).click();
  await expect(owner.getByText(/on its way to sam@/u)).toBeVisible();

  await settle();
  const invitation = (await emails()).find(({ to }) => to === "sam@millstreet.example");
  const page = await openBrowser(phone);
  await page.goto(/http\S+/u.exec(invitation?.text ?? "")?.[0] ?? "");
  await expect(page.getByText("Welcome to Mill Street School")).toBeVisible();
  // A reload keeps the invitation open.
  await page.reload();
  await page.getByLabel("Your name").fill("Sam Brennan");
  await page.getByLabel("Choose a password").fill("frogs in the pond");
  await page.getByRole("button", { name: "Get started" }).click();
  await page.getByRole("button", { name: "Menu" }).click();
  await expect(page.getByRole("link", { name: "School visits" }).last()).toBeVisible();
  for (const hidden of ["Homepage", "News", "Team", "Settings"])
    await expect(page.getByRole("link", { name: hidden, exact: true })).toHaveCount(0);
});
