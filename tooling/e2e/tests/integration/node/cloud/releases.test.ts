import { stat } from "node:fs/promises";
import { join } from "node:path";

import { expect } from "@playwright/test";
import { it } from "vitest";

import { openPage } from "../hosted";
import { definition, prebuiltProject, pressAndConfirm, productionOn, releaseOn } from "./project";

it("promotes the reviewed preview and rolls back to the previous live page", async () => {
  const {
    page,
    computer,
    writeDefinition,
    writePage,
    pakshi,
    cloud: { account },
  } = await prebuiltProject([
    "Create previews",
    "See previews",
    "Publish previews to production",
    "End previews",
    "See releases",
    "Roll back to an earlier release",
    "Download the source code",
  ]);
  expect((await stat(join(computer, "pakshi/login.json"))).mode & 0o777).toBe(0o600);

  await writeDefinition({ ...definition, collections: { notes: { made: "records", fields: {} } } });
  const first = await pakshi("deploy", "--prebuilt");
  expect(first.answer).toContain("Release 1 is live at https://walks.sites.example");
  expect(first.answer).toContain("https://walks--studio.sites.example");
  expect(first.answer).not.toContain("https://walks--studio.sites.example/studio/");
  expect(first.steps).toContain("Uploading");
  expect(first.answer).toContain("Its source is saved.");
  await writeDefinition(definition);
  await expect(pakshi("deploy", "--prebuilt")).rejects.toThrow(
    /notes, in 1 entry[\s\S]+`npx pakshi deploy --prebuilt --confirm walks`/u,
  );
  // As a window does when somebody comes back to it.
  const comeBack = () => page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await comeBack();
  await expect(productionOn(page)).toContainText(/Release\s*1/u);

  const pageOf = async (name = "walks") => (await account.visit(name).json()).page;
  await writePage("Down the hill");
  const { address: shown } = JSON.parse((await pakshi("preview", "--prebuilt", "--json")).answer);
  const { hostname } = new URL(shown);
  expect([await pageOf(hostname.split(".")[0]), await pageOf()]).toEqual([
    "Down the hill",
    "Up the hill",
  ]);
  await comeBack();
  await expect(page.getByRole("link", { name: hostname })).toBeVisible();
  await page.getByRole("button", { name: "Publish this build" }).click();
  const review = page.getByRole("dialog");
  await expect(review).toContainText("Release 1, build");
  await review.getByRole("button", { name: "Publish this build" }).click();
  await expect(review).toBeHidden({ timeout: 20_000 });
  await expect(productionOn(page)).toContainText(/Release\s*2/u);
  expect(await pageOf()).toBe("Down the hill");
  await page.getByRole("button", { name: /More for Build/u }).click();
  await pressAndConfirm(page, "End the preview", "menuitem");
  await expect(page.getByRole("link", { name: hostname })).toBeHidden();
  expect(account.visit(hostname.split(".")[0] ?? "").status).toBe(404);
  const { answer: back } = await pakshi("rollback");
  expect(back).toContain("What was release 1 is live again");
  expect(await pageOf()).toBe("Up the hill");
  expect(back).toContain("pull walks");
  expect((await pakshi("status")).answer).toMatch(
    /Release 3 of walks is live[\s\S]+near visitors in Africa[\s\S]+ 2 {2}went live/u,
  );
  await comeBack();
  await expect(productionOn(page)).toContainText(/Release\s*3/u);
  const pulled = await pakshi("pull", "walks", join(computer, "walks-3"), "--json");
  expect(JSON.parse(pulled.answer)).toMatchObject({ release: 3, isLive: true });

  // The releases say what changed and who did it, and somebody can go back to each.
  await openPage(page, "Releases");
  await expect(releaseOn(page, 2)).toContainText("ada@acme.example");
  await expect(releaseOn(page, 3)).toContainText("Online now");
  await expect(page.getByText("Online now")).toHaveCount(1);
}, 120_000);
