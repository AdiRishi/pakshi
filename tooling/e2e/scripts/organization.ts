import { expect, type Page } from "@playwright/test";

export async function createOrganization(page: Page, name: string) {
  await page.getByRole("button", { name: "New organization" }).click();
  await page.getByRole("dialog").getByLabel("Name").fill(name);
  await page.getByRole("button", { name: "Create organization" }).click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
}

async function choose(page: Page, label: string, option: string) {
  await page.getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

export async function openMyPermissions(page: Page, site: string) {
  const sites = page.getByRole("list", { name: "Site permissions" });
  await sites.getByRole("link", { name: site, exact: true }).click();
  const me = page.getByRole("listitem").filter({ hasText: "(you)" });
  await expect(me).toContainText("No permissions");
  await me.getByRole("link").click();
}

export async function grantPermissions(page: Page, permissions: readonly string[]) {
  for (const name of permissions) await page.getByRole("checkbox", { name }).check();
  const save = page.getByRole("button", { name: "Save permissions" });
  await save.click();
  await expect(save).toBeHidden();
  await expect(page.getByRole("region", { name: "Messages" })).toContainText("Permissions saved");
}

export async function createSite(
  page: Page,
  name: string,
  visitors: string,
  permissions: readonly string[],
) {
  await page.getByRole("textbox", { name: "Name", exact: true }).fill(name);
  await choose(page, "Where are most of its visitors?", visitors);
  await page.getByRole("button", { name: "Make the site" }).click();
  await openMyPermissions(page, name);
  await grantPermissions(page, ["See the site and its status", ...permissions]);
  const permissionsUrl = page.url();
  await page.goto(new URL(`/sites/${name}`, page.url()).href);
  await expect(page.getByText("Not online yet")).toBeVisible();
  return permissionsUrl;
}

export async function nominateStudioOwner(page: Page, site: string, email: string) {
  await page.getByRole("link", { name: `First Studio owner: ${site}`, exact: true }).click();
  await page.getByRole("button", { name: "Invite the first owner…" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Email address of the first owner").fill(email);
  await dialog.getByRole("button", { name: "Send invitation" }).click();
}
