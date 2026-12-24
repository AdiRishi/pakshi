import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { expect, type APIRequestContext, type APIResponse, type Page } from "@playwright/test";
import { Decision, StaffConfig, type Write } from "@repo/content-contract";
import * as Schema from "effect/Schema";

import { authenticatedResponse, roomInMinute } from "../http.ts";
import { launch, launchDemo, test } from "../installed-site.ts";
import { photo } from "./photo.ts";

const run = promisify(execFile);

const walk = {
  title: "Lighthouse Circuit",
  meetingPoint: "West jetty",
  startsAt: "2099-05-14T09:30:00.000Z",
  slug: "lighthouse-circuit",
};

const readSaved = Schema.decodeUnknownSync(
  Schema.Struct({ status: Schema.Literal("saved"), draft: Decision }),
);

const readGrant = Schema.decodeUnknownSync(
  Schema.Struct({ url: Schema.NonEmptyString, token: Schema.NonEmptyString }),
);

const readImage = Schema.decodeUnknownSync(
  Schema.Struct({ image: Schema.Struct({ id: Schema.NonEmptyString }) }),
);

/** Opens a preview the way Studio does. */
async function openPreview(page: Page, grant: ReturnType<typeof readGrant>) {
  await page.evaluate(({ url, token }) => {
    const form = document.createElement("form");
    form.method = "post";
    form.action = url;
    const input = document.createElement("input");
    input.type = "hidden";
    input.name = "token";
    input.value = token;
    form.append(input);
    document.body.append(form);
    form.submit();
  }, grant);
  await page.waitForURL(grant.url);
}

async function saved(pending: Promise<APIResponse>) {
  const response = await authenticatedResponse(pending);
  return readSaved(await response.json()).draft;
}

async function editor(staff: APIRequestContext, collection: string) {
  const send = (operation: string, data: Schema.Json) =>
    staff.post("api/content/" + operation, { data: JSON.stringify(data) });
  const response = await authenticatedResponse(send("config", null));
  const { collections } = Schema.decodeUnknownSync(StaffConfig)(await response.json());
  const definition = collections[collection];
  if (!definition) throw new Error(`Missing collection ${collection}`);
  const shown = { collection, fieldsVersion: definition.fieldsVersion };
  const action = (name: "publish" | "withdraw" | "preview", { id, locale, version }: Decision) =>
    send(name, { ...shown, id, locale, version });
  const save = (data: Write) => saved(send("save", { ...shown, ...data }));
  const read = (id: string, locale: string) => send("get", { collection, id, locale });

  async function grant(draft: Decision) {
    const response = await authenticatedResponse(action("preview", draft));
    return readGrant(await response.json());
  }

  return { action, save, read, grant };
}

test("running a demo leaves a workshop's saved service list alone", async ({
  createSite,
  page,
}) => {
  const cwd = await createSite("demo-workshop");
  {
    await using run = await launch(cwd);
    const services = await editor(run.staff, "services");
    const draft = await services.save({
      locale: "en",
      data: { name: "Gold leaf restoration", price: 140 },
    });
    await saved(services.action("publish", draft));
  }
  const restored = page.getByRole("heading", { name: "Gold leaf restoration" });
  const gallery = page.getByRole("heading", { name: "Gallery frames" });
  {
    await using demo = await launchDemo(cwd);
    await page.goto(demo.site);
    await expect(gallery).toBeVisible();
    await expect(page.getByText("From £48")).toBeVisible();
    await expect(restored).toHaveCount(0);
  }
  await using run = await launch(cwd);
  await page.goto(run.site);
  await expect(restored).toBeVisible();
  await expect(gallery).toHaveCount(0);
});

test("the default site publishes a service without installing the club's other modules", async ({
  createSite,
  page,
}) => {
  const cwd = await createSite("framer");
  await using run = await launch(cwd, "--fresh");
  const modules = await authenticatedResponse(run.staff.get("modules"));
  expect(await modules.json()).toMatchObject({ modules: ["content"] });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(run.site);
  await expect(page.getByRole("link", { name: "Ask for a quote" })).toBeVisible();
  const { save, action } = await editor(run.staff, "services");
  const draft = await save({
    locale: "en",
    data: {
      name: "Canvas stretching",
      price: 62,
      description:
        "https://example.com/art/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    },
  });
  const heading = page.getByRole("heading", { name: "Canvas stretching" });
  await page.reload();
  await expect(heading).toHaveCount(0);
  await authenticatedResponse(action("publish", draft));
  await page.reload();
  await expect(heading).toBeVisible();
  await expect(page.getByText("From £62")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test("a new site can limit its visitors, in development and as a build", async ({
  createSite,
  request,
}) => {
  const cwd = await createSite("limited");
  const worker = join(cwd, "src/worker.ts");
  const preview = 'if (pathname === "/__pakshi/preview")';
  const source = await readFile(worker, "utf8");
  expect(source).toContain(preview);
  const route = 'if (pathname === "/book") return Response.json(await site.limit("book"));';
  await writeFile(worker, source.replace(preview, route + preview));
  await run("pnpm", ["check"], { cwd });
  for (const flags of [[], ["--built"]] as const) {
    await using site = await launch(cwd, "--fresh", ...flags);
    await roomInMinute();
    const answers = [];
    for (let call = 0; call < 21; call++)
      answers.push(await (await request.get(new URL("/book", site.site).href)).json());
    expect(answers).toEqual([...Array(20).fill(true), false]);
  }
});

const fillSummaries = `import { defineWorkflow } from "pakshi/workflow";
import config from "../../pakshi.config";

export default defineWorkflow({
  site: config,
  input: { parse: () => null },
  async run({ step, site }) {
    const left: string[] = [];
    let cursor: string | undefined;
    do {
      const filled = await step.do("Page", async () => {
        const { items, nextCursor } = await site.content.services.drafts.list({ limit: 1, cursor });
        const skipped: string[] = [];
        for (const { id, version, data } of items) {
          if (!data.description) {
            skipped.push(id);
            continue;
          }
          const changes = { summary: data.description.slice(0, 11) };
          await site.content.services.drafts.update(id, { version, changes });
        }
        return { skipped, nextCursor };
      });
      left.push(...filled.skipped);
      cursor = filled.nextCursor ?? undefined;
    } while (cursor);
    return { left };
  },
});
`;

test("a workflow fills a new field on a site that already has entries", async ({ createSite }) => {
  const cwd = await createSite("summaries");
  const prices = { name: "Gallery frames", price: 48 };
  let empty: Decision;
  let live: Decision;
  {
    await using run = await launch(cwd);
    const { save, action } = await editor(run.staff, "services");
    empty = await save({ locale: "en", data: prices });
    const data = { ...prices, description: "Solid oak, cut to size" };
    live = await saved(action("publish", await save({ locale: "en", data })));
  }
  const collection = join(cwd, "src/collections/services.ts");
  const fields = await readFile(collection, "utf8");
  await writeFile(collection, fields.replace("fields: {", "fields: { summary: text(),"));
  const config = join(cwd, "pakshi.config.ts");
  const settings = await readFile(config, "utf8");
  await writeFile(
    config,
    settings
      .replace("defineSite }", "defineSite, workflow }")
      .replace("  modules: {", "  workflows: { summaries: workflow<null>() },\n  modules: {"),
  );
  await mkdir(join(cwd, "src/workflows"));
  await writeFile(join(cwd, "src/workflows/summaries.ts"), fillSummaries);

  await using run = await launch(cwd);
  const started = await run.staff.post("workflows", {
    data: { name: "summaries", key: "first", input: null },
  });
  const { id } = Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }))(
    await started.json(),
  );
  await expect
    .poll(async () => (await run.staff.get("workflows/" + id)).json())
    .toMatchObject({ status: "complete", output: { left: [empty.id] } });
  const { read } = await editor(run.staff, "services");
  const draft = await (await read(live.id, "en")).json();
  expect(draft.data).toMatchObject({ summary: "Solid oak, " });
  expect(draft.live.data).toEqual({ ...prices, description: "Solid oak, cut to size" });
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
  const change = async (file: string, from: string | RegExp, to: string) => {
    const source = await readFile(join(cwd, file), "utf8");
    const changed = source.replace(from, () => to);
    expect(changed, `${from} is not in ${file}`).not.toBe(source);
    await writeFile(join(cwd, file), changed);
  };
  const addImport = (file: string, line: string) => change(file, /^/u, line + "\n");

  await addImport("pakshi.config.ts", 'import { media } from "@pakshi/media";');
  await change("pakshi.config.ts", /modules: \{[^]*?\n {2}\}/u, example("pakshi.config.ts"));
  const services = "src/collections/services.ts";
  await addImport(services, 'import { media } from "pakshi";');
  const field = example("In the fields of src/collections/services.ts");
  await change(services, "fields: {", "fields: {\n" + field);
  await writeFile(join(cwd, "src/photos.ts"), example("src/photos.ts"));
  await writeFile(join(cwd, "src/services.ts"), example("src/services.ts"));
  await addImport("src/worker.ts", 'import { servePhoto } from "./photos";');
  const next = 'if (pathname === "/__pakshi/preview") return previewDraft(';
  const serve = example("In src/worker.ts, after createClient");
  await change("src/worker.ts", next, serve + "\n" + next);
  const list = "src/components/service-list.tsx";
  const [imported = "", , listed = ""] = example("In " + list).split("\n");
  await addImport(list, imported);
  await change(list, "export function ServiceList", listed + "\n\nexport function ServiceList");
  await change(list, 'readonly Pick<Service, "id" | "data">[]', "readonly Listed[]");
  await change(list, "map(({ id,", "map(({ id, photo,");
  await change(list, "</h3>", "</h3>\n" + example("In the list item"));
  const preview = example("In src/preview.tsx, where the page shows the draft");
  const shown = "  return page(\n    `${draft.data.name";
  await change("src/preview.tsx", shown, preview + "\n" + shown);
  await change("src/preview.tsx", "services={[draft]}", "services={[service]}");
}

test("the media guide adds photos to the default site", async ({ createSite, page }) => {
  const cwd = await createSite("photos");
  await run("pnpm", ["add", "--prefer-offline", "@pakshi/media"], { cwd });
  await addPhotos(cwd);
  await run("pnpm", ["check"], { cwd });
  await using site = await launch(cwd, "--fresh", "--built");
  const uploaded = await authenticatedResponse(
    site.staff.post("api/media/upload", {
      multipart: { original: await photo(page, 1440), folder: "", alt: "A gilded frame" },
    }),
  );
  const { image } = readImage(await uploaded.json());
  const { save, grant, action } = await editor(site.staff, "services");
  const data = { name: "Gilding", price: 90, photo: image.id };
  const draft = await save({ locale: "en", data });

  await openPreview(page, await grant(draft));
  const shown = page.getByRole("img", { name: "A gilded frame" });
  await expect(shown).toHaveJSProperty("naturalWidth", 640);

  await saved(action("publish", draft));
  await page.goto(site.site);
  await expect(shown).toHaveAttribute("srcset", /small 640w, .*large 1280w/u);
  await shown.evaluate((photo: HTMLImageElement) => photo.decode());
});

test("a stale publication leaves the draft private and its current preview works once", async ({
  weekendWalks,
  request,
}) => {
  await using run = await launch(weekendWalks, "--fresh", "--built");
  const { site, staff } = run;
  const { save, grant, action } = await editor(staff, "walks");
  const first = await save({ locale: "en", data: walk });
  const stale = await grant(first);
  const revised = await save({ ...first, data: { ...walk, meetingPoint: "Clock tower" } });
  const stalePublish = await authenticatedResponse(action("publish", first));
  expect(await stalePublish.json()).toMatchObject({ status: "conflict" });

  function preview({ url, token }: typeof stale) {
    expect(url).toBe(new URL("/__pakshi/preview", site).href);
    return request.post(url, { form: { token }, maxRedirects: 0 });
  }

  expect((await preview(stale)).status()).toBe(410);
  const current = await grant(revised);
  const page = await preview(current);
  await expect(page).toBeOK();
  expect(page.headers()["cache-control"]).toContain("no-store");
  expect(await page.text()).toContain("Clock tower");
  expect((await preview(current)).status()).toBe(410);

  const calendar = await request.get(new URL("/en/walks", site).href);
  await expect(calendar).toBeOK();
  expect(await calendar.text()).not.toContain(walk.title);
});

test("withdrawing a French walk removes it from that calendar and keeps English live", async ({
  weekendWalks,
  page,
}) => {
  await using run = await launch(weekendWalks, "--fresh", "--built");
  const { site, staff } = run;
  const { save, read, action } = await editor(staff, "walks");
  const first = await save({ locale: "en", data: walk });
  const english = await saved(action("publish", first));
  const frenchDraft = await authenticatedResponse(read(english.id, "fr"));
  const translation = await save({
    ...Schema.decodeUnknownSync(Decision)(await frenchDraft.json()),
    data: { ...walk, title: "Circuit du phare", meetingPoint: "Jetée ouest" },
  });
  const french = await saved(action("publish", translation));

  await page.goto(new URL("/fr/walks", site).href);
  await expect(page.getByText("Circuit du phare", { exact: true })).toBeVisible();
  const detail = new URL(`/fr/walks/${walk.slug}`, site).href;
  const published = await page.request.get(detail);
  await expect(published).toBeOK();
  expect(await published.text()).toContain("Jetée ouest");

  await saved(action("withdraw", french));
  const calendar = await page.reload();
  expect(calendar?.status()).toBe(200);
  await expect(page.getByText("Circuit du phare", { exact: true })).toHaveCount(0);
  await expect(page.getByText(walk.title, { exact: true })).toHaveCount(0);
  expect((await page.request.get(detail)).status()).toBe(404);

  await page.goto(new URL("/en/walks", site).href);
  await expect(page.getByText(walk.title, { exact: true })).toBeVisible();
});

test("a walk photo appears in private preview and is public only while the walk is live", async ({
  weekendWalks,
  page,
}) => {
  await using run = await launch(weekendWalks, "--fresh", "--built");
  const { site, staff, staffURL } = run;
  const { save, grant, action } = await editor(staff, "walks");

  const uploaded = await authenticatedResponse(
    staff.post("api/media/upload", {
      multipart: {
        original: await photo(page, 1440),
        folder: "Walks",
        alt: "Jetty",
      },
    }),
  );
  const { id } = readImage(await uploaded.json()).image;
  const alt = "The west jetty at dawn";
  const draft = await save({ locale: "en", data: { ...walk, photo: id, photoAlt: alt } });
  const photoURL = new URL(`/__pakshi/media/${id}/small`, site).href;
  const privateDraft = new URL("api/content/get", staffURL).href;
  const input = { collection: "walks", id: draft.id, locale: "en" };
  const headers = { origin: new URL(staffURL).origin };
  expect((await page.request.post(privateDraft, { data: input, headers })).status()).toBe(401);
  const privatePhoto = new URL(`api/media/file?id=${id}&size=small`, staffURL).href;
  expect((await page.request.get(privatePhoto)).status()).toBe(401);
  expect((await page.request.get(photoURL)).status()).toBe(404);

  const preview = await grant(draft);
  expect(preview.url).toBe(new URL("/__pakshi/preview", site).href);
  await openPreview(page, preview);
  const image = page.getByRole("img", { name: alt });
  await expect(image).toHaveAttribute("src", /^data:image\/webp;base64,/u);
  await expect(image).toHaveJSProperty("naturalWidth", 640);

  const live = await saved(action("publish", draft));
  await page.goto(new URL(`/en/walks/${walk.slug}`, site).href);
  await expect(image).toBeVisible();
  await image.evaluate((photo: HTMLImageElement) => photo.decode());
  const file = await page.request.get(photoURL);
  await expect(file).toBeOK();
  expect(file.headers()["content-type"]).toBe("image/webp");
  expect(file.headers()["cache-control"]).toBe("private, no-cache");
  const known = { "If-None-Match": file.headers()["etag"] ?? "" };
  expect((await page.request.get(photoURL, { headers: known })).status()).toBe(304);
  expect(
    (await page.request.get(new URL(`/__pakshi/media/${id}/original`, site).href)).status(),
  ).toBe(404);

  await saved(action("withdraw", live));
  expect((await page.request.get(photoURL, { headers: known })).status()).toBe(404);
});
