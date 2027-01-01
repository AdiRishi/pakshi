import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { chromium, expect } from "@playwright/test";
import { createStaffClient } from "@repo/staff-client";
import { describe, it, onTestFinished, type TestContext } from "vitest";

import { browserSite } from "./browser-site";
import { copySite, startDev } from "./dev-server";

const files = {
  "src/site.ts": `
import { content, defineSite, field, single } from "pakshi";

export const site = defineSite({
  name: "Harbour News",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  data: {
    home: single({ path: "/", fields: { title: field.text({ default: "Welcome" }) } }),
    articles: content({
      path: "/news/$slug",
      fields: { title: field.text(), slug: field.slug({ from: "title" }), isOver: field.boolean() },
    }),
  },
});
`,
  "src/news.ts": `
import { notFound } from "@tanstack/react-router";
import { field, query } from "pakshi";
import { site } from "./site";

export const openHome = query(async () => (await site.data.home.get()).title);
export const listNews = query(async () =>
  (await site.data.articles.all()).map(({ title, slug }) => ({ title, slug })),
);
export const findArticle = query({
  input: { slug: field.text() },
  run: async ({ input }) => {
    const { items } = await site.data.articles.list({ where: input, limit: 1 });
    const [{ id } = { id: "none" }] = items;
    return site.data.articles.get({ id }, { select: { title: true, isOver: true } });
  },
});
export const openArticle = query({
  input: { slug: field.text() },
  run: async ({ input }) => {
    const article = await findArticle(input);
    if (!article || article.isOver) return notFound();
    return article.title;
  },
});
`,
  "src/routes/__root.tsx": `
import { createRootRoute, HeadContent, Outlet, Scripts } from "@tanstack/react-router";
import { openHome } from "../news";

export const Route = createRootRoute({
  loader: () => openHome(),
  component: () => (
    <html lang="en">
      <head><HeadContent /></head>
      <body>
        <Outlet />
        <footer>{Route.useLoaderData()}</footer>
        <Scripts />
      </body>
    </html>
  ),
  notFoundComponent: () => <h1>No such address</h1>,
});
`,
  "src/routes/index.tsx": `
import { createFileRoute, Link } from "@tanstack/react-router";
import { openHome } from "../news";

export const Route = createFileRoute("/")({
  loader: () => openHome(),
  component: () => <main><h1>{Route.useLoaderData()}</h1><Link to="/news">News</Link><Link to="/nowhere">Lost</Link></main>,
});
`,
  "src/routes/news.tsx": `
import { createFileRoute, Link, Outlet } from "@tanstack/react-router";
import { listNews } from "../news";

export const Route = createFileRoute("/news")({
  loader: () => listNews(),
  head: () => ({
    meta: [{ title: "All news" }, { name: "author", content: "The desk" }],
    links: [{ rel: "canonical", href: "/all-news" }],
  }),
  component: () => (
    <main>
      <Link to="/">Home</Link>
      {Route.useLoaderData().map(({ title, slug }) => (
        <Link key={slug} to="/news/$slug" params={{ slug }}>{title}</Link>
      ))}
      <Outlet />
    </main>
  ),
});
`,
  "src/routes/news.$slug.tsx": `
import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { openArticle } from "../news";

export const Route = createFileRoute("/news/$slug")({
  loader: async ({ params }) => {
    const title = await openArticle(params);
    if (title === "Moved") throw notFound();
    return title;
  },
  head: ({ match }) => ({
    meta: [
      match.params.slug === "own" ? { title: "Written in code" } : undefined,
      match.search.sent ? { title: "Thanks" } : undefined,
    ],
    links: [undefined],
  }),
  component: () => (
    <>
      <h1>{Route.useLoaderData()}</h1>
      <Link from={Route.fullPath} to="." search={{}}>Go on</Link>
    </>
  ),
  notFoundComponent: () => <h1>Not here</h1>,
});
`,
};

describe("published page metadata", () => {
  const openSite = browserSite(files);
  async function newspaper(context: TestContext) {
    const { address, runtime, page } = await openSite(context);
    const staff = createStaffClient({ send: runtime.askAsStaff });
    const publish = async (values: { title: string; slug: string; isOver?: boolean }) => {
      const entry = { collection: "articles", id: crypto.randomUUID() };
      const { revision } = await staff.call("content.save_draft", {
        ...entry,
        language: "en-GB",
        values: { isOver: false, ...values },
        seo: {
          title: `${values.title} for Google`,
          description: "Two boats are home.",
          image: null,
        },
        revision: null,
      });
      const online = await staff.call("content.publish", {
        ...entry,
        languages: ["en-GB"],
        revision,
      });
      return { ...entry, revision: online.revision };
    };
    const storm = await publish({ title: "Storm", slug: "storm" });
    await publish({ title: "Own", slug: "own" });
    await publish({ title: "Old", slug: "old", isOver: true });
    await publish({ title: "Moved", slug: "moved" });

    return { address, staff, page, storm };
  }

  it("keeps overrides and drops unpublished metadata during navigation", async (context) => {
    const { address, staff, page, storm } = await newspaper(context);
    const problems: string[] = [];
    page.on("console", (line) => line.type() === "error" && problems.push(line.text()));
    const tag = (selector: string) => page.locator(selector);

    await page.goto(`${address}/news/storm`, { waitUntil: "networkidle" });
    await expect(page).toHaveTitle("Storm for Google");
    await expect(tag('meta[name="description"]')).toHaveAttribute("content", "Two boats are home.");
    await expect(tag('link[rel="canonical"]')).toHaveAttribute("href", `${address}/news/storm`);
    await expect(tag('meta[name="author"]')).toHaveCount(1);

    await page.getByRole("link", { name: "Home" }).click();
    await expect(page).toHaveTitle("Welcome");
    // The layout of an unknown address has read the entry of the first page.
    await page.getByRole("link", { name: "Lost" }).click();
    await expect(page.getByRole("heading")).toHaveText("No such address");
    await expect(tag('link[rel="canonical"]')).toHaveCount(0);
    await page.goBack();
    await page.getByRole("link", { name: "News" }).click();
    await expect(page).toHaveTitle("All news");
    await expect(tag('link[rel="canonical"]')).toHaveAttribute("href", "/all-news");
    await page.getByRole("link", { name: "Storm" }).click();
    await expect(page).toHaveTitle("Storm for Google");
    await expect(tag('meta[name="description"]')).toHaveCount(1);
    await expect(tag('link[rel="canonical"]')).toHaveAttribute("href", `${address}/news/storm`);

    await page.getByRole("link", { name: "Own" }).click();
    await expect(page).toHaveTitle("Written in code");
    await expect(tag('meta[name="description"]')).toHaveAttribute("content", "Two boats are home.");

    await page.goto(`${address}/news/storm?sent=1`, { waitUntil: "networkidle" });
    await expect(page).toHaveTitle("Thanks");
    await page.getByRole("link", { name: "Go on" }).click();
    await expect(page).toHaveTitle("Storm for Google");
    expect(problems).toEqual([]);

    // The browser has read it before, and the link is still there.
    await staff.call("content.unpublish", { ...storm, languages: ["en-GB"] });
    await page.getByRole("link", { name: "Own" }).click();
    await page.getByRole("link", { name: "Storm" }).click();
    await expect(page.getByRole("heading")).toHaveText("Not here");
    await expect(page).not.toHaveTitle("Storm for Google");
    await expect(tag('meta[name="description"]')).toHaveCount(0);
  }, 60_000);

  it("serves metadata only for published pages that the route displays", async (context) => {
    const { address } = await newspaper(context);
    const html = await (await fetch(`${address}/news/storm`)).text();
    expect(html).toContain("<title>Storm for Google</title>");
    for (const path of ["/news/old", "/news/moved", "/nowhere"]) {
      const gone = await fetch(address + path);
      expect(gone.status).toBe(404);
      const text = await gone.text();
      expect(text).not.toContain("for Google");
      expect(text).not.toContain(`rel="canonical" href="${address}`);
    }
  });
});

const counterRoute = (title: string) => `
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

export const Route = createFileRoute("/counter")({
  head: () => ({ meta: [{ title: "${title}" }] }),
  component: Counter,
});

function Counter() {
  const [count, setCount] = useState(0);
  return <button onClick={() => setCount(count + 1)}>{count} times</button>;
}
`;

it("says in development which input of a form nobody gets", async () => {
  const site = await copySite("examples/starter", "tooling/e2e");
  await writeFile(
    join(site, "src/site.ts"),
    `
import { defineSite, field, form } from "pakshi";

export const site = defineSite({
  name: "Harbour News",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  data: { tips: form({ fields: { words: field.text(), from: field.address({ optional: true }) } }) },
});
`,
  );
  await writeFile(
    join(site, "src/routes/index.tsx"),
    `
import { createFileRoute } from "@tanstack/react-router";
import { Form } from "pakshi/react";

export const Route = createFileRoute("/")({
  component: () => (
    <Form to="tips" button={<button name="how">Send</button>} thanks="Thank you">
      <textarea name="words" />
      <input name="from.city" />
      <input name="emial" />
    </Form>
  ),
});
`,
  );
  const { address } = await startDev(site);
  const browser = await chromium.launch();
  onTestFinished(() => browser.close());
  const page = await browser.newPage();
  const warnings: string[] = [];
  page.on("console", (line) => line.type() === "warning" && warnings.push(line.text()));
  await page.goto(address, { waitUntil: "networkidle" });
  expect(warnings.filter((line) => line.includes('<Form to="tips">'))).toEqual([
    expect.stringMatching(/on \/.*"emial".*no such field.*words.*from/u),
  ]);
});

it("wakes a page up, and shows a saved change of its route without loading it again", async () => {
  const site = await copySite("examples/starter", "tooling/e2e");
  const save = (title: string) =>
    writeFile(join(site, "src/routes/counter.tsx"), counterRoute(title));
  await save("Counter");
  const { address } = await startDev(site);
  const browser = await chromium.launch();
  onTestFinished(() => browser.close());
  const page = await browser.newPage();
  await page.goto(`${address}/counter`, { waitUntil: "networkidle" });
  await page.getByRole("button").click();
  await expect(page.getByRole("button")).toHaveText("1 times");
  await save("Another title");
  await expect(page).toHaveTitle("Another title");
  await expect(page.getByRole("button")).toHaveText("1 times");
});
