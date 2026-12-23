import { expect } from "@playwright/test";

import { openEnquiry, publishQuestions } from "../group-enquiry.ts";
import { launch, test } from "../installed-site.ts";

test("changing an earlier answer drops a hidden phone number from a French enquiry", async ({
  weekendWalks,
  page,
}) => {
  await using run = await launch(weekendWalks, "--fresh", "--built");
  await publishQuestions(run.staff, [
    {
      id: "call",
      control: "checkbox",
      label: "Call me",
      translations: { fr: { label: "Appelez-moi" } },
    },
    {
      id: "phone",
      control: "phone",
      required: true,
      step: "Details",
      label: "Phone",
      showWhen: { question: "call", equals: true },
      translations: { fr: { step: "Détails", label: "Téléphone" } },
    },
    {
      id: "interests",
      control: "multiChoice",
      label: "Interests",
      required: true,
      options: ["plants", "birds"],
      translations: {
        fr: { label: "Centres d'intérêt", optionLabels: { plants: "Flore", birds: "Oiseaux" } },
      },
    },
  ]);
  await page.goto(new URL("/fr/private-walks", run.site).href);
  await page.getByLabel("Adresse e-mail de contact").fill("lou@example.com");
  await page.getByLabel("Combien de places ?").fill("4");
  await page.getByLabel("Appelez-moi").check();
  await page.getByRole("button", { name: "Continuer" }).click();
  const phone = page.getByLabel("Téléphone");
  await phone.fill("+230 5555 1234");
  await page.getByLabel("Oiseaux").check();
  await page.getByRole("button", { name: /Modifier/ }).click();
  await page.getByLabel("Appelez-moi").uncheck();
  await page.getByRole("button", { name: "Continuer" }).click();
  await expect(phone).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Détails" })).toBeVisible();
  await expect(page.getByLabel("Oiseaux")).toBeChecked();
  await page.getByLabel("Flore").check();
  await page.getByRole("button", { name: "Envoyer la demande" }).click();
  await expect(page.getByRole("heading", { name: "Demande reçue" })).toBeVisible();
  const receipt = await page.locator("output").innerText();
  const submission = await openEnquiry(run.staff, receipt);
  expect(submission.locale).toBe("fr");
  expect(submission.answers).toEqual({
    email: "lou@example.com",
    places: 4,
    call: false,
    interests: ["plants", "birds"],
  });
});
