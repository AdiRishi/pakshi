import { startLocalRuntime, runtimeWorker } from "@pakshi/cli/local";
import { createStaffClient } from "@repo/staff-client";
import { content, defineSite, field, form } from "pakshi";
import { createSiteWorker } from "pakshi/worker";
import { afterAll, expect, it } from "vitest";

const site = defineSite({
  name: "A newspaper",
  timeZone: "Europe/London",
  languages: ["en"],
  data: {
    articles: content({
      path: "/news/$slug",
      fields: { title: field.text(), slug: field.slug({ from: "title" }) },
    }),
    tips: form({ fields: { tip: field.text() } }),
  },
});

/** Pages as a site has them. They know nothing about drafts. */
async function page(request: Request) {
  const { pathname } = new URL(request.url);
  const say = (text: string, status = 200) =>
    new Response(`<html><body>${text}</body></html>`, {
      status,
      headers: { "Content-Type": "text/html", "Cache-Control": "public, max-age=600" },
    });
  if (pathname === "/vote") {
    await site.data.tips.create({ tip: "From a page" });
    return say("Saved");
  }
  if (pathname === "/") {
    const { items } = await site.data.articles.list();
    const titles = items.map(({ title }) => title).join(", ");
    return new Response(`<html lang="fr"><body>${titles}</body></html>`, {
      headers: { "Content-Type": "text/html" },
    });
  }
  const article = await site.data.articles.get({ slug: pathname.split("/").at(-1) ?? "" });
  return article ? say(article.title) : say("Not found", 404);
}

const address = "https://news.test";
const worker = createSiteWorker({ site, handler: { fetch: page } });
const runtime = await startLocalRuntime({
  worker: await runtimeWorker(),
  address,
  secret: "shared",
  site: (request) => worker.fetch(request, bindings),
});
const bindings = { PAKSHI: { fetch: runtime.ask }, PAKSHI_SECRET: "shared" };
afterAll(() => runtime.stop());
const definition = await worker.fetch(
  new Request(`${address}/pakshi/definition`, { headers: { Authorization: "Bearer shared" } }),
  bindings,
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

  await expect(editor("/vote")).rejects.toThrow(/preview/u);
  expect((await visitor("/vote")).text).toContain("Saved");

  // The next version of the draft shows up without another click in Studio.
  await save("Storm kills three", draft.revision);
  expect((await editor("/news/storm")).text).toContain("Storm kills three");
  await editor("/pakshi/preview/end");
  expect((await editor("/news/storm")).text).toBe("<html><body>Storm</body></html>");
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
