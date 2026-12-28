import { expect } from "@playwright/test";
import { it } from "vitest";

import { openPage, openStudio, publish, staff, visit } from "./school";

it("edits just the second booking link in the English draft while visitors keep the published page", async () => {
  const banners = (caption: string) =>
    ["top", "bottom"].map((id) => ({ id, type: "booking", caption }));
  await publish(
    "homepage",
    ["en-GB", "fr"],
    { headline: "Visits", banners: banners("Book now") },
    { headline: "Visites", banners: banners("Réserver") },
    "homepage",
  );
  const page = await openStudio({ width: 1440, height: 900 });
  await openPage(page, "Website", "Homepage");
  const preview = page.frameLocator("iframe");
  const links = preview.getByRole("link", { name: "Book now" });
  await links.nth(1).click();
  const caption = page.getByRole("textbox", { name: "Caption" });
  await expect(caption).toBeFocused();
  const release = Promise.withResolvers<void>();
  await page.route("**/staff/call", async (route) => {
    if (route.request().postData()?.includes("content.save_draft")) await release.promise;
    await route.continue();
  });
  try {
    await caption.fill("Book a visit");
    await expect(preview.getByRole("link", { name: "Book a visit" })).toBeVisible();
    await expect(links).toHaveCount(1);
  } finally {
    release.resolve();
  }
  await expect
    .poll(async () =>
      (await staff.call("content.open", { collection: "homepage", id: "homepage" })).languages.map(
        ({ values }) => values["banners"],
      ),
    )
    .toMatchObject([
      [
        { id: "top", caption: "Book now" },
        { id: "bottom", caption: "Book a visit" },
      ],
      banners("Réserver"),
    ]);
  await page.getByRole("button", { name: /^French/u }).click();
  await expect(preview.getByRole("link", { name: "Réserver" })).toHaveCount(2);
  await page.getByRole("button", { name: "Go to field" }).press("Enter");
  await page.getByRole("menuitem", { name: "Welcome" }).press("Enter");
  await expect(page.getByRole("textbox", { name: "Welcome" })).toBeFocused();
  await page.getByRole("button", { name: "Add a section" }).click();
  await expect(page.getByRole("menuitem", { name: "Booking v1" })).toHaveCount(0);
  await page.getByRole("menuitem", { name: "Booking v2" }).click();
  await expect(page.getByRole("textbox", { name: "Note", exact: true })).toBeVisible();
  const published = await visit("/");
  expect(published).toContain("Book now");
  expect(published).not.toContain("Book a visit");
});
