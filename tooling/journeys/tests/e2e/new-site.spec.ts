import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { expect } from "@playwright/test";

import { acceptInvitation, launch, test } from "../installed-site.ts";
import { photo } from "./photo.ts";

const run = promisify(execFile);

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

/** Follows the steps in the documentation, so a step that stops working fails here. */
async function addPhotos(cwd: string) {
  const guide = new URL("../../../../docs/capabilities/media.mdx", import.meta.url);
  const page = await readFile(guide, "utf8");
  const example = (title: string) => {
    const [, rest] = page.split(`title="${title}"\n`);
    if (!rest) throw new Error(`The guide has no example called ${title}`);
    return rest.slice(0, rest.indexOf("\n```"));
  };
  const edit = (file: string, from: string | RegExp, to: string) =>
    change(join(cwd, file), from, to);
  const addImport = (file: string, line: string) => edit(file, /^/u, line + "\n");

  await addImport("pakshi.config.ts", 'import { media } from "@pakshi/media";');
  await edit("pakshi.config.ts", /modules: \{[^]*?\n {2}\}/u, example("pakshi.config.ts"));
  const services = "src/collections/services.ts";
  await addImport(services, 'import { media } from "pakshi";');
  const field = example("In the fields of src/collections/services.ts");
  await edit(services, "fields: {", "fields: {\n" + field);
  await writeFile(join(cwd, "src/photos.ts"), example("src/photos.ts"));
  await writeFile(join(cwd, "src/services.ts"), example("src/services.ts"));
  await addImport("src/worker.ts", 'import { servePhoto } from "./photos";');
  const next = 'if (pathname === "/__pakshi/preview") return previewDraft(';
  const serve = example("In src/worker.ts, after createClient");
  await edit("src/worker.ts", next, serve + "\n" + next);
  const list = "src/components/service-list.tsx";
  const [imported = "", , listed = ""] = example("In " + list).split("\n");
  await addImport(list, imported);
  await edit(list, "export function ServiceList", listed + "\n\nexport function ServiceList");
  await edit(list, 'readonly Pick<Service, "id" | "data">[]', "readonly Listed[]");
  await edit(list, "map(({ id,", "map(({ id, photo,");
  await edit(list, "</h3>", "</h3>\n" + example("In the list item"));
  const preview = example("In src/preview.tsx, where the page shows the draft");
  const shown = "  return page(\n    `${draft.data.name";
  await edit("src/preview.tsx", shown, preview + "\n" + shown);
  await edit("src/preview.tsx", "services={[draft]}", "services={[service]}");
}

test("a developer follows the media guide, and visitors see a service with its photo", async ({
  createSite,
  page,
}) => {
  const cwd = await createSite("photos");
  await run("pnpm", ["add", "--prefer-offline", "@pakshi/media"], { cwd });
  await addPhotos(cwd);
  await run("pnpm", ["check"], { cwd });
  await using site = await launch(cwd, "--fresh", "--built", "--owner=owner@example.com");
  await acceptInvitation(page, site.inviteFile);
  await page.getByRole("link", { name: "New entry" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Gilding");
  await page.getByLabel("Starting price in pounds").fill("90");
  await page.getByRole("button", { name: /Choose an image$/u }).click();
  const frame = { ...(await photo(page, 1440)), name: "frame.png" };
  await page.getByRole("dialog").locator('input[type="file"]').first().setInputFiles(frame);
  await page.getByRole("dialog").last().getByRole("textbox").first().fill("A gilded frame");
  await page.getByRole("button", { name: "Upload 1 image" }).click();
  await expect(page.getByRole("button", { name: "Remove frame.png" })).toBeVisible();
  await page.getByRole("button", { name: "Review and publish" }).click();
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.getByText("Published", { exact: true }).first()).toBeVisible();

  await page.goto(site.site);
  const shown = page.getByRole("img", { name: "A gilded frame" });
  await shown.evaluate((photo: HTMLImageElement) => photo.decode());
});

const ownTest = `
import assert from "node:assert/strict";
import { after, test } from "node:test";

import { startSite } from "@pakshi/cli/testing";

const local = await startSite();
after(() => local.stop());

test("visitors see what staff publish", async () => {
  const { collections } = await local.staff.content("config", null);
  const shown = { collection: "services", fieldsVersion: collections.services?.fieldsVersion ?? "" };
  const data = { name: "Oak frames", price: 40 };
  const saved = await local.staff.content("save", { ...shown, locale: "en", data });
  assert(saved.status === "saved");
  const { id, version } = saved.draft;
  await local.staff.content("publish", { ...shown, id, locale: "en", version });
  assert.match(await (await fetch(local.site)).text(), /Oak frames/u);
});
`;

test("a developer's own test starts the site and publishes to it", async ({ createSite }) => {
  const cwd = await createSite("own-tests");
  await mkdir(join(cwd, "tests"));
  await writeFile(join(cwd, "tests/services.test.ts"), ownTest);
  const { stdout } = await run("pnpm", ["check"], { cwd });
  expect(stdout).toContain("ℹ pass 1");
});
