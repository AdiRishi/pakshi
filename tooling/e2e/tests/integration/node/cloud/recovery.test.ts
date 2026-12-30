import { stat } from "node:fs/promises";
import { join } from "node:path";

import { expect } from "@playwright/test";
import { noteState } from "@repo/testing/cloudflare";
import { contentOf, doBusiness, fillShop } from "@repo/testing/cloudflare/shop-data";
import { it } from "vitest";

import { installStarter } from "../../../../scripts/copy-site.ts";
import { createSite } from "../../../../scripts/organization.ts";
import { workspace } from "../dev-server";
import { openPage } from "../hosted";
import { definition, prebuiltProject, pressAndConfirm, productionOn } from "./project";

it("recovers an offline site and restores its earlier records in another project", async () => {
  const {
    page,
    computer,
    folder,
    write,
    pakshi,
    cloud: { address, account },
  } = await prebuiltProject([
    "See the names of secrets",
    "Save and replace secrets",
    "See domains",
    "Add, change and remove domains",
    "Delete the site and bring it back",
    "Sign everybody out of the site",
    "Take the records back to an earlier time",
    "Copy all data",
  ]);
  await pakshi("deploy", "--prebuilt");
  const comeBack = () => page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await comeBack();
  await expect(productionOn(page)).toContainText(/Release\s*1/u);
  await openPage(page, "Secrets");
  // The page refreshes itself, and a lost request takes nothing away from somebody who types.
  await page.getByRole("button", { name: "Save a secret" }).click();
  await page.getByLabel("Name").fill("WEATHER_KEY");
  await page.route(/_serverFn/u, (route) => route.abort());
  await comeBack();
  await expect(page.getByText("This page couldn't be refreshed")).toBeAttached();
  await expect(page.getByLabel("Name")).toHaveValue("WEATHER_KEY");
  await page.unroute(/_serverFn/u);
  await comeBack();
  await expect(page.getByText("This page couldn't be refreshed")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("alertdialog").getByRole("button").last().click();

  await openPage(page, "Domains");
  await page.getByRole("button", { name: "Add a domain" }).click();
  await page.getByLabel("Domain", { exact: true }).fill("www.walks.example");
  // The button works, and then the connection is lost. The page stays, and shows the domain by itself.
  await page.route(/_serverFn/u, (route) =>
    route.request().method() === "GET" ? route.abort() : route.continue(),
  );
  await page.getByRole("dialog").getByRole("button", { name: "Add a domain" }).click();
  await expect(page.getByText("This page couldn't be refreshed")).toBeVisible();
  await page.unroute(/_serverFn/u);
  await expect(page.getByText("_pakshi.www.walks.example").first()).toBeVisible();
  expect((await pakshi("domain", "list")).answer).toContain(
    "https://www.walks.example (doesn't show the site yet)",
  );

  expect((await pakshi("destroy", "--confirm", "walks")).answer).toContain("walks is offline");
  expect(account.visit("walks").ok).toBe(false);
  await openPage(page, "Overview");
  await pressAndConfirm(page, "Bring it back");
  await expect(productionOn(page)).toContainText(/Release\s*1/u);
  const databaseOf = (id: number) => {
    const found = [...account.databases.values()][id];
    if (!found) throw new Error(`There is no database ${id}.`);
    return found;
  };
  await expect
    .poll(async () => (await pakshi("status")).answer, { timeout: 20_000 })
    .not.toContain("happening now");
  const renewed = await pakshi("secret", "renew", "--confirm", "walks");
  expect(renewed.answer).toContain("Everybody has to sign in again");
  const database = databaseOf(0);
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
  const rewound = await pakshi("rewind", earlier, "--confirm", "walks");
  expect(contentOf(sql)).toBe(records);
  expect(rewound.answer).toMatch(/npx pakshi rewind 20\S+Z/u);
  await comeBack();
  await expect(page.getByText("The records were taken back")).toBeVisible();

  const copy = join(folder, "copy");
  expect((await pakshi("backup", copy)).answer).toContain("has the records of walks");
  await page.goto(`${address}/sites/new`);
  await createSite(page, "hills", "The United Kingdom, and the rest of Western Europe", [
    "Deploy to production",
    "Restore a backup",
    "Download the source code",
  ]);
  await write("pakshi.json", JSON.stringify({ cloud: "hills" }));
  expect((await pakshi("deploy", "--dry-run")).answer).toContain("- Put hills online");
  await installStarter(workspace, folder);
  expect((await pakshi("restore", copy)).answer).toContain(
    "https://hills.sites.example has the records and files",
  );
  expect(contentOf(databaseOf(1).sql)).toBe(records);
  const pulled = join(computer, "hills");
  await pakshi("pull", "hills", pulled);
  await expect(stat(join(pulled, "copy"))).rejects.toThrow("ENOENT");
  await comeBack();
  await expect(productionOn(page)).toContainText(/Release\s*1/u);
  await expect(page.getByText("npx @pakshi/cli pull hills")).toBeVisible();

  await page.goto(`${address}/sites/nothing-here`);
  await expect(page.getByRole("heading", { name: "This page isn't here" })).toBeVisible();
}, 180_000);
