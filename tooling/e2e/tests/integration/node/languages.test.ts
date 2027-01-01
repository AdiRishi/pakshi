import { type Browser, chromium, expect, type Route } from "@playwright/test";
import type { CallMessage } from "@repo/definition/wire";
import { createStaffClient } from "@repo/staff-client";
import { aroundAll, it, onTestFinished } from "vitest";

import { buildSite, openBuiltSite } from "./built-site";

const files = {
  "src/site.ts": `
import { content, defineSite, field, single } from "pakshi";

export const site = defineSite({
  name: "Singing School",
  timeZone: "Asia/Kolkata",
  languages: ["en", "hi"],
  email: { from: "hello@school.example" },
  accounts: { join: "anyone" },
  data: {
    home: single({ path: "/$language", fields: { title: field.text({ translated: true }) } }),
    courses: content({
      path: "/$language/courses/$slug",
      fields: { title: field.text({ translated: true }), slug: field.slug({ from: "title" }) },
    }),
  },
});
`,
  "src/school.ts": `
import { notFound } from "@tanstack/react-router";
import { action, field, query } from "pakshi";
import { site } from "./site";

export const openHome = query(async () => (await site.data.home.get()).title);
export const listCourses = query(async () =>
  (await site.data.courses.all({ orderBy: { title: "asc" } })).map(({ title }) => title).join(),
);
export const prepare = query(() => null);
export const openCourse = query({
  input: { slug: field.text() },
  run: async ({ input }) => {
    const course = await site.data.courses.get(input, { fallback: true, select: { title: true } });
    return course?.title ?? notFound();
  },
});
export const readSlowly = query(async () => {
  if (site.language === "en") await site.data.courses.count();
  return "Slow in " + site.language;
});
export const say = action(async () => (await site.data.home.get()).title + " " + site.language);
`,
  "src/routes/index.tsx": `
import { createFileRoute } from "@tanstack/react-router";
import { openHome } from "../school";

export const Route = createFileRoute("/")({
  loader: () => openHome(),
  component: () => <h1>{Route.useLoaderData()}</h1>,
});
`,
  "src/routes/_school.tsx": `
import { createFileRoute, Link, Outlet } from "@tanstack/react-router";
import { listCourses } from "../school";

export const Route = createFileRoute("/_school")({
  loader: () => listCourses(),
  component: () => (
    <main>
      <nav>{Route.useLoaderData()}</nav>
      <Link to="/$language" params={{ language: "en" }} preload="intent">English</Link>
      <Link to="/$language" params={{ language: "hi" }} preload="intent">हिन्दी</Link>
      <Link to="/$language/courses/$slug" params={{ language: "en", slug: "raga" }} preload="intent">
        Raga in English
      </Link>
      <a href="/pakshi/sign-in">Sign in</a>
      <Link to="/$language/slow" params={{ language: "en" }}>Slow in English</Link>
      <Link to="/$language/slow" params={{ language: "hi" }}>Slow in Hindi</Link>
      <Link to="/$language/courses/$slug" params={{ language: "hi", slug: "breath" }}>Breath</Link>
      <Outlet />
    </main>
  ),
});
`,
  "src/routes/_school.$language.index.tsx": `
import { createFileRoute } from "@tanstack/react-router";
import { Time } from "pakshi/react";
import { useState } from "react";
import { openHome, say } from "../school";

const starts = new Date("2027-02-14T09:00:00Z");

export const Route = createFileRoute("/_school/$language/")({
  loader: () => openHome(),
  component: Home,
});

function Home() {
  const [said, setSaid] = useState("");
  const ask = async () => {
    const answer = await say();
    if (answer.ok) setSaid(answer.value);
  };
  return (
    <>
      <h1>{Route.useLoaderData()}</h1>
      <Time id="here" value={starts} />
      <Time id="day" value="2027-02-14" options={{ weekday: "long" }} />
      <Time id="theirs" value={starts} show="time" zone="visitor" />
      <button onClick={ask}>Say</button>
      <output>{said}</output>
    </>
  );
}
`,
  "src/routes/_school.$language.courses.$slug.tsx": `
import { createFileRoute } from "@tanstack/react-router";
import { openCourse, prepare } from "../school";

export const Route = createFileRoute("/_school/$language/courses/$slug")({
  loader: async ({ params }) => {
    await prepare();
    return openCourse({ slug: params.slug });
  },
  component: () => <h1>{Route.useLoaderData()}</h1>,
});
`,
  "src/routes/_school.$language.slow.tsx": `
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { openHome, readSlowly } from "../school";

export const Route = createFileRoute("/_school/$language/slow")({
  loader: async () => {
    const title = await readSlowly();
    performance.mark(title);
    return title;
  },
  component: Slow,
});

function Slow() {
  const [home, setHome] = useState("");
  return (
    <>
      <h1>{Route.useLoaderData()}</h1>
      <button onClick={async () => setHome(await openHome())}>Read home</button>
      <output>{home}</output>
    </>
  );
}
`,
  "src/routes/$language.tsx": `
import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/$language")({ component: Outlet });
`,
  "src/routes/$language.feed.ts": `
import { createFileRoute } from "@tanstack/react-router";
import { site } from "../site";

export const Route = createFileRoute("/$language/feed")({
  server: { handlers: { GET: () => new Response("Feed in " + site.language) } },
});
`,
};

let build: Awaited<ReturnType<typeof buildSite>>;
let browser: Browser;
aroundAll(async (run) => {
  await using cleanup = new AsyncDisposableStack();
  build = await buildSite(files, "starter", (release) => cleanup.defer(release));
  browser = await chromium.launch();
  cleanup.defer(() => browser.close());
  await run();
}, 60_000);

async function school(letThrough?: (body: ArrayBuffer) => Promise<void>) {
  const { address, runtime } = await openBuiltSite(build, letThrough);
  const staff = createStaffClient({ send: runtime.askAsStaff });
  const publish = async (
    collection: string,
    id: string,
    texts: { readonly [language: string]: { title: string; slug?: string } },
  ) => {
    let revision: string | null = null;
    for (const [language, values] of Object.entries(texts))
      ({ revision } = await staff.call("content.save_draft", {
        collection,
        id,
        language,
        values,
        seo: null,
        revision,
      }));
    if (revision === null) throw new Error("There is nothing to publish.");
    await staff.call("content.publish", {
      collection,
      id,
      languages: Object.keys(texts),
      revision,
    });
  };
  await publish("home", "home", { en: { title: "Welcome" }, hi: { title: "स्वागत" } });
  await publish("courses", crypto.randomUUID(), {
    en: { title: "Raga", slug: "raga" },
    hi: { title: "राग", slug: "raga" },
  });
  await publish("courses", crypto.randomUUID(), { en: { title: "Breath", slug: "breath" } });

  const page = await browser.newPage({ locale: "hi-IN", timezoneId: "America/New_York" });
  onTestFinished(() => page.close());
  const problems: string[] = [];
  page.on("console", (line) => line.type() === "error" && problems.push(line.text()));
  const title = page.getByRole("heading");
  const courses = page.getByRole("navigation");
  const link = (name: string) => page.getByRole("link", { name, exact: true });

  return { address, page, problems, title, courses, link };
}

it("uses the page language for times, the shared layout and actions", async () => {
  const { address, page, problems, title, courses, link } = await school();
  // An address without a language has that of the browser.
  await page.goto(address);
  await expect(title).toHaveText("स्वागत");

  // The server's clock is UTC, the visitor's is in New York, and the school is in India.
  expect(await (await fetch(`${address}/en`)).text()).toMatch(/February 14, 2027 at 2:30.PM/u);
  await page.goto(`${address}/en`, { waitUntil: "networkidle" });
  await expect(title).toHaveText("Welcome");
  await expect(page.locator("#here")).toHaveText(/February 14, 2027 at 2:30.PM/u);
  await expect(page.locator("#day")).toHaveText("Sunday");
  await expect(page.locator("#theirs")).toHaveText(/4:00.AM/u);
  await expect(courses).toHaveText("Breath,Raga");
  const isLoaded = page.waitForResponse("**/_serverFn/**");
  await link("हिन्दी").hover();
  await isLoaded;
  await link("हिन्दी").click();
  await expect(title).toHaveText("स्वागत");
  await expect(page.locator("#here")).toHaveText(/14 फ़रवरी 2027.*2:30/u);
  await expect(page.locator("#day")).toHaveText("रविवार");
  // The same layout is around both pages.
  await expect(courses).toHaveText("राग");
  await page.getByRole("button", { name: "Say" }).click();
  await expect(page.getByRole("status")).toHaveText("स्वागत hi");

  expect(problems).toEqual([]);
});

it("links an untranslated course back to its English address", async () => {
  const { address, page, problems, title, link } = await school();
  await page.goto(`${address}/hi`, { waitUntil: "networkidle" });
  const html = await (await fetch(`${address}/hi/courses/breath`)).text();
  expect(html).toContain("<title>Breath</title>");
  await link("Breath").click();
  await expect(title).toHaveText("Breath");
  await expect(page).toHaveTitle("Breath");
  const canonical = page.locator('link[rel="canonical"]');
  await expect(canonical).toHaveAttribute("href", `${address}/en/courses/breath`);

  expect(problems).toEqual([]);
});

it("keeps the language of the chosen page when another navigation finishes late", async () => {
  const counting = Promise.withResolvers<void>();
  const finishCount = Promise.withResolvers<void>();
  const { address, page, problems, title, courses, link } = await school(async (body) => {
    const { call }: CallMessage = JSON.parse(new TextDecoder().decode(body));
    if (call !== "data.count") return;
    counting.resolve();
    await finishCount.promise;
  });
  const canonical = page.locator('link[rel="canonical"]');
  await page.goto(`${address}/hi`, { waitUntil: "networkidle" });
  // Somebody looks at the other language, and then opens a page in their own.
  await link("English").click();
  await expect(title).toHaveText("Welcome");
  await link("हिन्दी").hover();
  await link("Raga in English").click();
  await expect(title).toHaveText("Raga");
  await expect(courses).toHaveText("Breath,Raga");

  // A page still loads in English when somebody changes to Hindi.
  await page.goto(`${address}/en`, { waitUntil: "networkidle" });
  const preparing = Promise.withResolvers<Route>();
  await page.route("**/_serverFn/**", (route) => preparing.resolve(route), { times: 1 });
  await link("Raga in English").hover();
  const preload = await preparing.promise;
  await link("हिन्दी").click();
  await expect(title).toHaveText("स्वागत");
  await expect(courses).toHaveText("राग");

  // The click can start a fresh loader. Let the original preload ask for the course first.
  const resumeClick = Promise.withResolvers<void>();
  await page.route(preload.request().url(), async (route) => {
    await resumeClick.promise;
    await route.continue();
  });
  const raga = `${address}/en/courses/raga`;
  try {
    await link("Raga in English").click();
    await expect(page).toHaveURL(raga);
    const [course] = await Promise.all([
      page.waitForRequest(/_serverFn.*raga/u),
      preload.continue(),
    ]);
    const response = await course.response();
    expect(await response?.text()).toContain("Raga");
  } finally {
    resumeClick.resolve();
    await page.unrouteAll({ behavior: "wait" });
  }
  await expect(title).toHaveText("Raga");
  await expect(courses).toHaveText("Breath,Raga");
  await expect(page).toHaveTitle("Raga");
  await expect(canonical).toHaveAttribute("href", raga);

  // Pakshi's own page goes on in the language of the page, and not in that of the browser.
  await link("Sign in").click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await page.goBack({ waitUntil: "networkidle" });

  // Hold English at the Runtime. Playwright routing disables the cache that can hold up Hindi.
  const hindi = `${address}/hi/slow`;
  try {
    await link("Slow in English").click();
    await expect(page).toHaveURL(`${address}/en/slow`);
    await counting.promise;
    await link("Slow in Hindi").click();
    await expect(page).toHaveURL(hindi);
    await expect(title).toHaveText("Slow in hi");
    await expect(courses).toHaveText("राग");
  } finally {
    finishCount.resolve();
  }
  // Once the browser has read English, ask for fresh data on the page that won.
  await page.waitForFunction(() => performance.getEntriesByName("Slow in en", "mark").length > 0);
  await page.getByRole("button", { name: "Read home" }).click();
  await expect(page.getByRole("status")).toHaveText("स्वागत");
  await expect(page).toHaveURL(hindi);
  await expect(title).toHaveText("Slow in hi");
  await expect(courses).toHaveText("राग");
  expect(problems).toEqual([]);
}, 60_000);

it("serves only the configured languages at translated routes", async () => {
  const { address } = await openBuiltSite(build);
  const open = async (path: string) => {
    const answer = await fetch(address + path, { headers: { Accept: "text/html" } });
    return [answer.status, await answer.text()] as const;
  };
  expect(await open("/hi/feed")).toEqual([200, "Feed in hi"]);
  for (const path of ["/old-story", "/fr/courses/raga", "/fr/feed"])
    expect([path, (await open(path))[0]]).toEqual([path, 404]);
}, 60_000);
