import { expect } from "@playwright/test";
import { it } from "vitest";

import { openPage } from "../hosted";
import { prebuiltProject } from "./project";

it("shows a pause on pooled previews separately from the live site's file limit", async () => {
  const { page, pakshi } = await prebuiltProject([]);
  await pakshi("deploy", "--prebuilt");
  const site = page.url();
  await openPage(page, "All sites");
  await openPage(page, "Installation");
  const storage = page.getByRole("group", { name: "Managed file storage" });
  await storage.getByRole("button", { name: "View limits" }).click();
  await storage.getByRole("button", { name: "Set site limit" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Live site limit").fill("1048576");
  await dialog.getByLabel("All previews of a site").fill("0");
  await dialog.getByLabel("Reason").fill("Keep the remaining space for live files");
  await dialog.getByRole("button", { name: "Review impact" }).click();
  await expect(dialog).toContainText("Live sites with no space left (0)");
  await expect(dialog).toContainText("Sites with no preview space left (1)");
  await dialog.getByRole("button", { name: "Apply limits" }).click();
  await expect(storage).toContainText("Limit of 1,048,576 bytes");

  await page.goto(site);
  await openPage(page, "Usage");
  const files = page.getByRole("group", { name: "Managed file storage" });
  const pool = (name: string) =>
    files.getByRole("listitem").filter({ has: page.getByText(name, { exact: true }) });
  await expect(pool("Live files")).toContainText("Limit of 1,048,576 bytes");
  await expect(pool("All previews of a site")).toContainText("Limit of 0 bytes");
}, 60_000);
