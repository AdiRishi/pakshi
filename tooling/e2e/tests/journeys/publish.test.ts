import { expect } from "@playwright/test";
import { it } from "vitest";

import { openPage, openStudio, staff, visit } from "../integration/node/studio/school";

it("publishes an autosaved translation without republishing the original headline", async () => {
  const page = await openStudio();
  await openPage(page, "Website", "Homepage");
  const publish = page.getByRole("button", { name: "Publish", exact: true });
  const confirm = page.getByRole("dialog").getByRole("button", { name: "Publish" });
  await page.getByRole("button", { name: /^French/u }).click();
  await page.getByLabel("Headline").fill("Venez découvrir notre école");
  await publish.click();
  await confirm.click();
  await expect(publish).toBeHidden();

  await page.getByRole("button", { name: /^English/u }).click();
  await page.getByLabel("Headline").fill("Come and see our school");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await expect(publish).toBeVisible();
  expect(await visit("/")).toContain("Welcome to Mill Street School");
  await publish.click();
  await confirm.click();
  await expect(publish).toHaveCount(0);
  expect(await visit("/")).toContain("Come and see our school");
  const versions = await staff.call("content.versions", { collection: "homepage", id: "homepage" });
  expect(versions.filter((version) => version.isPublished)).toMatchObject([
    { languages: ["en-GB"] },
    { languages: ["fr"] },
  ]);
});
