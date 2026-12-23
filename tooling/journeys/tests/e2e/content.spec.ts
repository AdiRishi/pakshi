import { expect, type APIRequestContext, type APIResponse } from "@playwright/test";
import { Decision, type Write } from "@repo/content-contract";
import * as Schema from "effect/Schema";

import { authenticatedResponse } from "../http.ts";
import { launch, test } from "../installed-site.ts";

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

function save(staff: APIRequestContext, data: Write) {
  return saved(staff.post("content/walks", { data }));
}

function action(
  staff: APIRequestContext,
  name: "publish" | "withdraw" | "preview",
  data: Decision,
) {
  return staff.post(`content/walks/${encodeURIComponent(data.id)}/${name}`, { data });
}

async function grant(staff: APIRequestContext, draft: Decision) {
  const response = await authenticatedResponse(action(staff, "preview", draft));
  return readGrant(await response.json());
}

test("a stale publication leaves the draft private and its current preview works once", async ({
  weekendWalks,
  request,
}) => {
  await using run = await launch(weekendWalks, "--fresh", "--built");
  const { site, staff } = run;
  const first = await save(staff, { locale: "en", data: walk });
  const stale = await grant(staff, first);
  const revised = await save(staff, { ...first, data: { ...walk, meetingPoint: "Clock tower" } });
  const stalePublish = await authenticatedResponse(action(staff, "publish", first));
  expect(await stalePublish.json()).toMatchObject({ status: "conflict" });

  function preview({ url, token }: typeof stale) {
    expect(url).toBe(new URL("/__pakshi/preview", site).href);
    return request.post(url, { form: { token }, maxRedirects: 0 });
  }

  expect((await preview(stale)).status()).toBe(410);
  const current = await grant(staff, revised);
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
  const first = await save(staff, { locale: "en", data: walk });
  const english = await saved(action(staff, "publish", first));
  const frenchDraft = await authenticatedResponse(
    staff.get(`content/walks/${english.id}?locale=fr`),
  );
  const translation = await save(staff, {
    ...Schema.decodeUnknownSync(Decision)(await frenchDraft.json()),
    data: { ...walk, title: "Circuit du phare", meetingPoint: "Jetée ouest" },
  });
  const french = await saved(action(staff, "publish", translation));

  await page.goto(new URL("/fr/walks", site).href);
  await expect(page.getByText("Circuit du phare", { exact: true })).toBeVisible();
  const detail = new URL(`/fr/walks/${walk.slug}`, site).href;
  const published = await page.request.get(detail);
  await expect(published).toBeOK();
  expect(await published.text()).toContain("Jetée ouest");

  await saved(action(staff, "withdraw", french));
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

  async function photo(width: number) {
    const image = await page.evaluate((width) => {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = width / 2;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Cannot draw a walk photo");
      context.fillStyle = "#227d8c";
      context.fillRect(0, 0, canvas.width, canvas.height);
      return canvas.toDataURL("image/png");
    }, width);
    return {
      name: `jetty-${width}.png`,
      mimeType: "image/png",
      buffer: Buffer.from(image.slice("data:image/png;base64,".length), "base64"),
    };
  }

  const small = await photo(640);
  const uploaded = await authenticatedResponse(
    staff.post("media", {
      multipart: {
        original: await photo(1440),
        small,
        large: await photo(1280),
        folder: "Walks",
        alt: "Jetty",
      },
    }),
  );
  const { id } = Schema.decodeUnknownSync(Schema.Struct({ id: Schema.NonEmptyString }))(
    await uploaded.json(),
  );
  const alt = "The west jetty at dawn";
  const draft = await save(staff, { locale: "en", data: { ...walk, photo: id, photoAlt: alt } });
  const photoURL = new URL(`/__pakshi/media/${id}/small`, site).href;
  const privateDraft = new URL(`content/walks/${draft.id}?locale=en`, staffURL);
  expect((await page.request.get(privateDraft.href)).status()).toBe(401);
  expect((await page.request.get(new URL(`media/${id}/small`, staffURL).href)).status()).toBe(401);
  expect((await page.request.get(photoURL)).status()).toBe(404);

  const preview = await grant(staff, draft);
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

  const live = await saved(action(staff, "publish", draft));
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

  await saved(action(staff, "withdraw", live));
  expect((await page.request.get(photoURL)).status()).toBe(404);
});
