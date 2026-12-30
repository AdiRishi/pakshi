import type { Page } from "@playwright/test";
import { type SiteDefinition, siteFormat } from "@repo/definition";
import { addedModulesFile, noAddedModules } from "@repo/definition/hosting";

import { createProject } from "../hosted";

export const definition: SiteDefinition = {
  format: siteFormat,
  name: "Walks",
  timeZone: "UTC",
  languages: ["en"],
  collections: {},
  pages: {},
  secrets: [],
  handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
};

const build = ".cloudflare/output/v1";
export async function prebuiltProject(permissions: readonly string[]) {
  const site = await createProject("walks", ["Deploy to production", ...permissions]);
  const { write } = site;
  await write(
    "package.json",
    JSON.stringify({ scripts: { build: "true" }, dependencies: { pakshi: "1.0.0" } }),
  );
  await write(`${build}/definition.json`, JSON.stringify(definition));
  await write(`${build}/${addedModulesFile}`, noAddedModules);
  const worker = { compatibilityDate: "2026-12-01", manifest: { mainModule: "index.js" } };
  await write(`${build}/workers/default/worker.config.json`, JSON.stringify(worker));
  await write(`${build}/workers/default/assets/walks.txt`, "Up the hill");
  const writePage = (page: string) => write(`${build}/workers/default/bundle/index.js`, page);
  await writePage("Up the hill");
  return {
    ...site,
    writePage,
    writeDefinition: (site: SiteDefinition) =>
      write(`${build}/definition.json`, JSON.stringify(site)),
  };
}

export async function pressAndConfirm(
  page: Page,
  name: string,
  role: "button" | "menuitem" = "button",
) {
  await page.getByRole(role, { name }).first().click();
  await page.getByRole("alertdialog").getByRole("button", { name }).click();
}

/** The part of a site's page that says what visitors get. */
export const productionOn = (page: Page) => page.getByRole("group", { name: "Production" });
export const releaseOn = (page: Page, number: number) =>
  page.getByRole("listitem").filter({ hasText: `Release ${number}` });
