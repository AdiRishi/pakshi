import { expect } from "@playwright/test";
import { contentOf } from "@repo/testing/cloudflare/shop-data";
import { it } from "vitest";

import { grantPermissions } from "../../../../scripts/organization.ts";
import { openPage } from "../hosted";
import { prebuiltProject, shopHistory } from "./project";

const read = "See the site and its status";
const denied = 'You have no project "walks" with permission for this action';

it("reports a deleted secret and scheduled site deletion without access to status", async () => {
  const { page, permissionsUrl, pakshi } = await prebuiltProject([
    "See the names of secrets",
    "Save and replace secrets",
  ]);
  await openPage(page, "Secrets");
  await page.getByRole("button", { name: "Save a secret" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill("WEATHER_KEY");
  await dialog.getByLabel("Value").fill("example");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("WEATHER_KEY", { exact: true })).toBeVisible();
  await page.goto(permissionsUrl);
  for (const name of [
    read,
    "Deploy to production",
    "See the names of secrets",
    "Save and replace secrets",
  ])
    await page.getByRole("checkbox", { name }).uncheck();
  await grantPermissions(page, ["Delete secrets"]);
  await expect(pakshi("status")).rejects.toThrow(denied);
  const removed = await pakshi("secret", "delete", "WEATHER_KEY");
  expect(removed.answer.trim()).toBe("Deleted WEATHER_KEY.");
  await expect(pakshi("secret", "list")).rejects.toThrow(denied);
  await page.getByRole("checkbox", { name: "Delete secrets" }).uncheck();
  await grantPermissions(page, ["See the names of secrets"]);
  expect((await pakshi("secret", "list")).answer).toContain("walks has no secrets");
  await page.getByRole("checkbox", { name: "See the names of secrets" }).uncheck();
  await grantPermissions(page, ["Delete the site and bring it back"]);
  const scheduled = await pakshi("destroy", "--confirm", "walks", "--json");
  await expect(pakshi("status")).rejects.toThrow(denied);
  await grantPermissions(page, [read]);
  const { dataGoesAt } = JSON.parse((await pakshi("status", "--json")).answer);
  expect(dataGoesAt).toEqual(expect.any(String));
  expect(JSON.parse(scheduled.answer)).toEqual({ deleted: [], dataGoesAt });
}, 120_000);

it("leaves the release and records alone if rollback and rewind cannot check status", async () => {
  const {
    page,
    permissionsUrl,
    pakshi,
    writePage,
    cloud: { account },
  } = await prebuiltProject([
    "Roll back to an earlier release",
    "Take the records back to an earlier time",
  ]);
  await pakshi("deploy", "--prebuilt");
  await writePage("Down the hill");
  await pakshi("deploy", "--prebuilt");
  const { sql, earlier } = shopHistory(account);
  const latest = contentOf(sql);
  await page.goto(permissionsUrl);
  await page.getByRole("checkbox", { name: read }).uncheck();
  await page.getByRole("checkbox", { name: "Deploy to production" }).uncheck();
  await grantPermissions(page, []);
  await expect(pakshi("rollback")).rejects.toThrow(denied);
  await expect(pakshi("rewind", earlier, "--confirm", "walks")).rejects.toThrow(denied);

  await grantPermissions(page, [read]);
  const status = JSON.parse((await pakshi("status", "--json")).answer);
  expect(status).toMatchObject({ live: { release: 2 }, working: null, rewind: null });
  expect(contentOf(sql)).toBe(latest);
}, 120_000);
