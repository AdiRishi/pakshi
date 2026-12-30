import { expect } from "@playwright/test";
import { it } from "vitest";

import { limitBranchVisits, openPage, openStudio } from "./school";

it("lets an owner approve who loses access while the release stays offline", async () => {
  await limitBranchVisits();
  const page = await openStudio({ width: 390, height: 844 });
  await openPage(page, "Settings");
  await page.getByRole("link", { name: "Team" }).click();
  await page.getByRole("button", { name: "Review a release…" }).click();
  await page.getByLabel("Release number").fill("3");
  await page.keyboard.press("Enter");

  const access = page.getByRole("table", { name: /^Branch visits, Developer/u });
  await expect(access.getByRole("row", { name: "See Yes Lost" })).toBeVisible();
  const approve = page.getByRole("button", { name: "Approve this access" });
  await approve.click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Approve this access" }).click();
  await expect(page.getByText("The release isn't online yet")).toBeVisible();
  await expect(page.getByText(/Your website runs release 2 now/u)).toBeVisible();
  await expect(approve).toHaveCount(0);
});
