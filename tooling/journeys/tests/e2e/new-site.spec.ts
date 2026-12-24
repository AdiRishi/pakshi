import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect } from "@playwright/test";

import { applyGuide, followGuide } from "../guide.ts";
import { acceptInvitation, launch, test } from "../installed-site.ts";
import { photo } from "./photo.ts";

async function change(file: string, from: string | RegExp, to: string) {
  const source = await readFile(file, "utf8");
  const changed = source.replace(from, () => to);
  expect(changed, `${from} is not in ${file}`).not.toBe(source);
  await writeFile(file, changed);
}

test("a developer adds a field to a new site, and staff publish a service with it", async ({
  createSite,
  page,
  browser,
}) => {
  const cwd = await createSite("framer");
  await using site = await launch(cwd, "--fresh", "--owner=owner@example.com");
  await acceptInvitation(page, site.inviteFile);
  await page.getByRole("link", { name: "New entry" }).click();
  const turnaround = page.getByLabel("Turnaround");
  await expect(page.getByLabel("Name", { exact: true })).toBeVisible();
  await expect(turnaround).toHaveCount(0);

  const list = join(cwd, "src/components/service-list.tsx");
  await change(list, "data: { name,", "data: { turnaround, name,");
  await change(list, "</h3>", "</h3>\n<p>{turnaround}</p>");
  await change(
    join(cwd, "src/collections/services.ts"),
    "fields: {",
    'fields: { turnaround: text({ label: "Turnaround" }),',
  );
  await expect(async () => {
    await page.reload();
    await expect(turnaround).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });

  await page.getByLabel("Name", { exact: true }).fill("Canvas stretching");
  await page.getByLabel("Starting price in pounds").fill("62");
  await turnaround.fill("Ready in three days");
  await page.getByRole("button", { name: "Review and publish" }).click();
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.getByText("Published", { exact: true }).first()).toBeVisible();
  await using visitor = await browser.newPage();
  await visitor.goto(site.site);
  await expect(visitor.getByRole("heading", { name: "Canvas stretching" })).toBeVisible();
  await expect(visitor.getByText("From £62")).toBeVisible();
  await expect(visitor.getByText("Ready in three days")).toBeVisible();
});

test("Editable pages and photos: visitors see a service with its photo and longer text", async ({
  createSite,
  page,
}) => {
  const cwd = await createSite("photos");
  await applyGuide(cwd, "content");
  await followGuide(cwd, "content", "richtext");
  await using site = await launch(cwd, "--fresh", "--built", "--owner=owner@example.com");
  await acceptInvitation(page, site.inviteFile);
  await page.getByRole("link", { name: "New entry" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Gilding");
  await page.getByLabel("Starting price in pounds").fill("90");
  const about = page.getByRole("textbox", { name: "About this service" });
  await about.fill("We use real gold leaf.");
  await about.press("ControlOrMeta+a");
  await page.getByRole("button", { name: "Bold" }).click();
  await page.getByRole("button", { name: /Choose an image$/u }).click();
  const frame = { ...(await photo(page, 1440)), name: "frame.png" };
  await page.getByRole("dialog").locator('input[type="file"]').first().setInputFiles(frame);
  await page.getByRole("dialog").last().getByRole("textbox").first().fill("A gilded frame");
  await page.getByRole("button", { name: "Upload 1 file" }).click();
  await expect(page.getByRole("button", { name: "Remove frame.png" })).toBeVisible();
  await page.getByRole("button", { name: "Review and publish" }).click();
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.getByText("Published", { exact: true }).first()).toBeVisible();

  await page.goto(site.site);
  const shown = page.getByRole("img", { name: "A gilded frame" });
  await shown.evaluate((photo: HTMLImageElement) => photo.decode());
  await expect(page.getByRole("strong")).toHaveText("We use real gold leaf.");
});
