import { fromPakshi } from "@repo/definition/hosting";
import { runtimeWorker, startLocalRuntime } from "@repo/local";
import { createStaffClient } from "@repo/staff-client";
import { content, defineSite, field, form } from "pakshi";
import { RichText } from "pakshi/react";
import { createSiteWorker } from "pakshi/worker";
import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, expect, it } from "vitest";

const site = defineSite({
  name: "A newspaper",
  timeZone: "Europe/London",
  languages: ["en"],
  data: {
    articles: content({
      path: "/news/$slug",
      fields: {
        title: field.text(),
        slug: field.slug({ from: "title" }),
        body: field.richText({ optional: true, blocks: { facts: { lines: field.text() } } }),
      },
    }),
    tips: form({ fields: { tip: field.text() } }),
  },
});

type Story = NonNullable<Awaited<ReturnType<typeof site.data.articles.get>>>;
/** It trusts the types, so a block without its lines breaks it. */
const Story = ({ title, body }: Story) =>
  createElement(
    Fragment,
    null,
    title,
    body &&
      createElement(RichText<{ facts: { id: string; lines: string } }>, {
        value: body,
        blocks: { facts: ({ lines }) => lines.split("\n").join(" / ") },
      }),
  );

/** Pages as a site has them. They know nothing about drafts. */
async function page(request: Request) {
  const { pathname } = new URL(request.url);
  const say = (text: string, status = 200) =>
    new Response(`<html><body>${text}</body></html>`, {
      status,
      headers: { "Content-Type": "text/html", "Cache-Control": "public, max-age=600" },
    });
  if (pathname === "/vote") {
    await site.system.data.tips.create({ tip: "From a page" });
    return say("Saved");
  }
  if (pathname === "/") {
    // As a list does that a job uses too. The draft is there for the browser, whoever asks.
    const { items } = await site.system.data.articles.list({ limit: 10 });
    const titles = items.map(({ title }) => title).join(", ");
    return new Response(`<html lang="fr"><body>${titles}</body></html>`, {
      headers: { "Content-Type": "text/html" },
    });
  }
  const article = await site.data.articles.get({ slug: pathname.split("/").at(-1) ?? "" });
  if (!article) return say("Not found", 404);
  return say(renderToStaticMarkup(createElement(Story, article)));
}

const address = "https://news.test";
/** As TanStack Start does with a redirect that a page throws. */
async function answer(request: Request) {
  try {
    return await page(request);
  } catch (thrown) {
    if (thrown instanceof Response) return thrown;
    throw thrown;
  }
}
const worker = createSiteWorker({ site, handler: { fetch: answer } });
const runtime = await startLocalRuntime({
  worker: await runtimeWorker(),
  address,
  site: (request) => worker.fetch(request, bindings, fromPakshi),
});
const bindings = { PAKSHI: { fetch: runtime.ask } };
afterAll(() => runtime.stop());
const definition = await worker.fetch(
  new Request(`${address}/pakshi/definition`),
  bindings,
  fromPakshi,
);
await runtime.use(await definition.json());
const staff = createStaffClient({ send: runtime.askAsStaff });

/** A browser that keeps its cookies. */
function openBrowser() {
  const cookies = new Map<string, string>();
  return async (path: string, init: RequestInit = {}) => {
    const cookie = [...cookies].map(([name, value]) => `${name}=${value}`).join("; ");
    const response = await worker.fetch(
      new Request(new URL(path, address), { headers: { Cookie: cookie }, ...init }),
      bindings,
    );
    for (const line of response.headers.getSetCookie()) {
      const [, name = "", value = ""] = /^([^=]+)=([^;]*)/u.exec(line) ?? [];
      if (value) cookies.set(name, value);
      else cookies.delete(name);
    }
    return { response, text: await response.text() };
  };
}

it("shows a draft to one browser only, and lets nothing be saved from there", async () => {
  const entry = { collection: "articles", id: crypto.randomUUID() };
  const save = (title: string, revision: string | null) =>
    staff.call("content.save_draft", {
      ...entry,
      language: "en",
      values: { title },
      seo: null,
      revision,
    });
  const first = await save("Storm", null);
  const live = await staff.call("content.publish", {
    ...entry,
    languages: ["en"],
    revision: first.revision,
  });
  const draft = await save("Storm kills two", live.revision);

  const { url } = await staff.call("content.preview", { ...entry, language: "en" });
  const [editor, visitor] = [openBrowser(), openBrowser()];
  const opened = await editor(url);
  expect(opened.response.headers.get("Location")).toBe(`${address}/news/storm`);
  const preview = await editor("/news/storm");
  expect(preview.text).toContain("Storm kills two");
  expect(preview.text).toContain("This is a preview.");
  expect(preview.response.headers.get("Cache-Control")).toBe("private, no-store");
  const french = await editor("/");
  expect(french.text).toContain("Storm kills two");
  expect(french.text).toContain("Ceci est un aperçu.");

  // Somebody else gets hold of the link, while the editor still looks at the draft.
  expect((await visitor(url)).response.status).toBe(410);
  const [seen, home] = await Promise.all([visitor("/news/storm"), visitor("/"), editor("/")]);
  expect(seen.text).toBe("<html><body>Storm</body></html>");
  expect(seen.response.headers.get("Cache-Control")).toBe("public, max-age=600");
  expect(home.text).not.toContain("kills");
  const guess = { headers: { Cookie: "__Host-pakshi-preview=guess" } };
  expect((await openBrowser()("/news/storm", guess)).text).not.toContain("kills");

  const tips = async () =>
    (
      await staff.call("records.list", {
        collection: "tips",
        show: "all",
        search: null,
        where: {},
        orderBy: [],
        limit: 10,
        cursor: null,
      })
    ).items.map(({ values }) => values["tip"]);
  const vote = await editor("/vote");
  const why = await editor(vote.response.headers.get("Location") ?? "");
  expect(why.text).toContain("nothing is saved, sent or paid");
  expect(await tips()).toEqual([]);
  expect((await visitor("/vote")).text).toContain("Saved");
  expect(await tips()).toEqual(["From a page"]);

  // The next version of the draft shows up without another click in Studio.
  await save("Storm kills three", draft.revision);
  expect((await editor("/news/storm")).text).toContain("Storm kills three");
  await editor("/pakshi/preview/end");
  expect((await editor("/news/storm")).text).toBe("<html><body>Storm</body></html>");
});

it("leaves out what isn't finished, and says so", async () => {
  const entry = { collection: "articles", id: crypto.randomUUID(), language: "en" };
  type Values = Parameters<typeof staff.call<"content.save_draft">>[1]["values"];
  const bodyWith = (lines: string | null): Values[string] => ({
    $text: {
      document: {
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: "Stay inside." }] },
          { type: "block", attrs: { id: "one", block: "facts", values: { lines } } },
        ],
      },
      plain: "",
    },
  });
  let revision: string | null = null;
  const save = async (values: Values) => {
    const state = await staff.call("content.save_draft", { ...entry, values, seo: null, revision });
    ({ revision } = state);
  };
  await save({ title: "Cyclone", body: bodyWith(null) });
  expect(await staff.call("content.unfinished", entry)).toEqual({
    isShown: true,
    missing: ["Body, Facts, Lines: Please fill this in."],
    paths: ["body.1.lines"],
  });
  const { url } = await staff.call("content.preview", entry);
  const editor = openBrowser();
  await editor(url);
  const look = async () => (await editor("/news/cyclone")).text;
  expect(await look()).toMatch(/Cyclone<div><p>Stay inside.<\/p><\/div>.*What isn't finished/u);

  await save({ body: bodyWith("Water\nCandles") });
  const whole = await look();
  expect(whole).toContain("Water / Candles");
  expect(whole).not.toContain("What isn't finished");

  // Without a title there is no page, so the last good one stays.
  await save({ title: null });
  expect(await staff.call("content.unfinished", entry)).toMatchObject({ isShown: false });
  expect(await look()).toMatch(/Cyclone.*Water \/ Candles.*What isn't finished/u);
});

it("previews an entry that was never published, at the address that it will have", async () => {
  const entry = { collection: "articles", id: crypto.randomUUID() };
  await staff.call("content.save_draft", {
    ...entry,
    language: "en",
    values: { title: "Coming soon" },
    seo: null,
    revision: null,
  });
  const { url } = await staff.call("content.preview", { ...entry, language: "en" });
  const editor = openBrowser();
  const { response } = await editor(url);
  expect(response.headers.get("Location")).toBe(`${address}/news/coming-soon`);
  expect((await editor("/news/coming-soon")).text).toContain("Coming soon");
  expect((await openBrowser()("/news/coming-soon")).response.status).toBe(404);
});
