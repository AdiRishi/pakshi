import { expect, type APIRequestContext, type APIResponse } from "@playwright/test";
import { ContentConfig, Decision, type Write } from "@repo/content-contract";
import * as Schema from "effect/Schema";

import { authenticatedResponse } from "../http.ts";
import { launch, launchDemo, test } from "../installed-site.ts";
import { photo } from "./photo.ts";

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

async function saved(pending: Promise<APIResponse>) {
  const response = await authenticatedResponse(pending);
  return readSaved(await response.json()).draft;
}

async function editor(staff: APIRequestContext, collection: string) {
  const response = await authenticatedResponse(staff.get("content"));
  const config = Schema.decodeUnknownSync(ContentConfig)(await response.json());
  const definition = config.collections[collection];
  if (!definition) throw new Error(`Missing collection ${collection}`);
  const params = new URLSearchParams();
  for (const field of Object.keys(definition.fields)) params.append("field", field);
  const path = "content/" + encodeURIComponent(collection);

  function action(name: "publish" | "withdraw" | "preview", data: Decision) {
    return staff.post(`${path}/${encodeURIComponent(data.id)}/${name}`, { data, params });
  }

  function save(data: Write) {
    return saved(staff.post(path, { data, params }));
  }

  async function grant(draft: Decision) {
    const response = await authenticatedResponse(action("preview", draft));
    return readGrant(await response.json());
  }

  return { action, save, grant };
}

test("running a demo leaves a workshop's saved service list alone", async ({
  createSite,
  page,
}) => {
  const cwd = await createSite("demo-workshop");
  {
    await using run = await launch(cwd);
    const draft = await saved(
      run.staff.post("content/services", {
        data: { locale: "en", data: { name: "Gold leaf restoration", price: 140 } },
      }),
    );
    await saved(run.staff.post(`content/services/${draft.id}/publish`, { data: draft }));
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
  expect(await modules.json()).toEqual(["content"]);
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
  const { save, action } = await editor(staff, "walks");
  const first = await save({ locale: "en", data: walk });
  const english = await saved(action("publish", first));
  const frenchDraft = await authenticatedResponse(
    staff.get(`content/walks/${english.id}?locale=fr`),
  );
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

  const small = await photo(page, 640);
  const uploaded = await authenticatedResponse(
    staff.post("media", {
      multipart: {
        original: await photo(page, 1440),
        small,
        large: await photo(page, 1280),
        folder: "Walks",
        alt: "Jetty",
      },
    }),
  );
  const { id } = Schema.decodeUnknownSync(Schema.Struct({ id: Schema.NonEmptyString }))(
    await uploaded.json(),
  );
  const alt = "The west jetty at dawn";
  const draft = await save({ locale: "en", data: { ...walk, photo: id, photoAlt: alt } });
  const photoURL = new URL(`/__pakshi/media/${id}/small`, site).href;
  const privateDraft = new URL(`content/walks/${draft.id}?locale=en`, staffURL);
  expect((await page.request.get(privateDraft.href)).status()).toBe(401);
  expect((await page.request.get(new URL(`media/${id}/small`, staffURL).href)).status()).toBe(401);
  expect((await page.request.get(photoURL)).status()).toBe(404);

  const preview = await grant(draft);
  expect(preview.url).toBe(new URL("/__pakshi/preview", site).href);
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
  }, preview);
  await page.waitForURL(preview.url);
  const image = page.getByRole("img", { name: alt });
  await expect(image).toHaveAttribute(
    "src",
    `data:image/png;base64,${small.buffer.toString("base64")}`,
  );
  await expect(image).toHaveJSProperty("naturalWidth", 640);

  const live = await saved(action("publish", draft));
  await page.goto(new URL(`/en/walks/${walk.slug}`, site).href);
  await expect(image).toBeVisible();
  await image.evaluate((photo: HTMLImageElement) => photo.decode());
  const file = await page.request.get(photoURL);
  await expect(file).toBeOK();
  expect(await file.body()).toEqual(small.buffer);
  expect(file.headers()["cache-control"]).toContain("no-store");
  expect(
    (await page.request.get(new URL(`/__pakshi/media/${id}/original`, site).href)).status(),
  ).toBe(404);

  await saved(action("withdraw", live));
  expect((await page.request.get(photoURL)).status()).toBe(404);
});
