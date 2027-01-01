import { expect } from "@playwright/test";
import { it } from "vitest";

import { openPage } from "../hosted";
import { prebuiltProject } from "./project";

it("shows a reviewed notice limit on the site without changing its letter allowance", async () => {
  const { page, pakshi } = await prebuiltProject([]);
  await pakshi("deploy", "--prebuilt");
  const site = page.url();
  await openPage(page, "All sites");
  await openPage(page, "Installation");
  const notices = page.getByRole("group", { name: "Receipts and other notices" });
  await notices.getByRole("button", { name: "View limits" }).click();
  await notices.getByRole("button", { name: "Set site limit" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Site limit").fill("3000");
  await dialog.getByLabel("Reason").fill("More receipts for the winter sale");
  await dialog.getByRole("button", { name: "Review impact" }).click();
  await expect(dialog).toContainText("Limit of 3,000");
  await dialog.getByRole("button", { name: "Apply limits" }).click();
  await expect(notices).toContainText("Limit of 3,000");

  await page.goto(site);
  await openPage(page, "Usage");
  const mail = page.getByRole("group", { name: "Daily email limits" });
  const pool = (name: string) =>
    mail.getByRole("listitem").filter({ has: page.getByText(name, { exact: true }) });
  await expect(pool("Receipts and other notices")).toContainText("Limit of 3,000");
  await expect(pool("Letters")).toContainText("Limit of 2,000");
}, 60_000);
