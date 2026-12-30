import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";

import type { Page } from "@playwright/test";
import { type SiteDefinition, siteFormat } from "@repo/definition";
import { addedModulesFile, noAddedModules } from "@repo/definition/hosting";
import { type FakeAccount, noteState } from "@repo/testing/cloudflare";
import { contentOf, doBusiness, fillShop } from "@repo/testing/cloudflare/shop-data";

import { workspace } from "../dev-server";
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
  const snapshot = () =>
    promisify(execFile)(
      process.execPath,
      [join(workspace, "apps/cli/tests/snapshot.ts"), "walks"],
      {
        cwd: site.folder,
      },
    );
  const writePage = async (page: string) => {
    await write("src/site.ts", `export default ${JSON.stringify(page)}`);
    await write(`${build}/workers/default/bundle/index.js`, page);
    await snapshot();
  };
  await writePage("Up the hill");
  return {
    ...site,
    writePage,
    writeDefinition: async (site: SiteDefinition) => {
      await write("src/definition.json", JSON.stringify(site));
      await write(`${build}/definition.json`, JSON.stringify(site));
      await snapshot();
    },
  };
}

export function shopHistory(account: Pick<FakeAccount, "databases" | "files" | "buckets">) {
  const [database] = account.databases.values();
  if (!database) throw new Error("Missing walks database");
  const { sql, live } = database;
  fillShop(sql, account.files, 20, definition, [...account.buckets].at(-1));
  // As the Runtime writes down the live release. The fake one has no table for it.
  sql
    .prepare("INSERT INTO pakshi_releases VALUES (?, ?, 0, 0, NULL)")
    .run(live, JSON.stringify(definition));
  const records = contentOf(sql);
  const earlier = "2026-12-25T09:00:00.000Z";
  noteState(database, Date.parse(earlier));
  doBusiness(sql, 1);
  return { sql, records, earlier };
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
