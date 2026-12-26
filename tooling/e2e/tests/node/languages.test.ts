import { chromium, expect } from "@playwright/test";
import { createStaffClient } from "@repo/staff-client";
import { it, onTestFinished } from "vitest";

import { buildSite, openBuiltSite } from "./built-site";

const files = {
  "src/site.ts": `
import { content, defineSite, field, single } from "pakshi";

export const site = defineSite({
  name: "Singing School",
  timeZone: "Asia/Kolkata",
  languages: ["en", "hi"],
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
  (await site.data.courses.all()).map(({ title }) => title).join(),
);
export const prepare = query(async () => {
  await new Promise((resolve) => setTimeout(resolve, 1000));
  return null;
});
export const openCourse = query({
  input: { slug: field.text() },
  run: async ({ input }) => (await site.data.courses.get(input))?.title ?? notFound(),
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
      <Outlet />
    </main>
  ),
});
`,
  "src/routes/_school.$language.index.tsx": `
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { openHome, say } from "../school";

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
  return <><h1>{Route.useLoaderData()}</h1><button onClick={ask}>Say</button><output>{said}</output></>;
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
};

it("shows everything on a page in the language of its address, also while another page loads", async () => {
  const { address, runtime } = await openBuiltSite(await buildSite(files));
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

  const browser = await chromium.launch();
  onTestFinished(() => browser.close());
  const page = await browser.newPage({ locale: "hi-IN" });
  const problems: string[] = [];
  page.on("console", (line) => line.type() === "error" && problems.push(line.text()));
  const title = page.getByRole("heading");
  const courses = page.getByRole("navigation");
  const link = (name: string) => page.getByRole("link", { name, exact: true });

  // An address without a language has that of the browser.
  await page.goto(address);
  await expect(title).toHaveText("स्वागत");

  await page.goto(`${address}/en`, { waitUntil: "networkidle" });
  await expect(title).toHaveText("Welcome");
  await expect(courses).toHaveText("Raga");
  const isLoaded = page.waitForResponse("**/_serverFn/**");
  await link("हिन्दी").hover();
  await isLoaded;
  await link("हिन्दी").click();
  await expect(title).toHaveText("स्वागत");
  // The same layout is around both pages.
  await expect(courses).toHaveText("राग");
  await page.getByRole("button", { name: "Say" }).click();
  await expect(page.getByRole("status")).toHaveText("स्वागत hi");

  // Somebody looks at the other language, and then opens a page in their own.
  await link("English").click();
  await expect(title).toHaveText("Welcome");
  await link("हिन्दी").hover();
  await link("Raga in English").click();
  await expect(title).toHaveText("Raga");
  await expect(courses).toHaveText("Raga");

  // A page still loads in English when somebody changes to Hindi.
  await page.goto(`${address}/en`, { waitUntil: "networkidle" });
  const isLoading = page.waitForRequest("**/_serverFn/**");
  await link("Raga in English").hover();
  await isLoading;
  await link("हिन्दी").click();
  await expect(title).toHaveText("स्वागत");
  await link("Raga in English").click();
  await expect(title).toHaveText("Raga");
  await expect(courses).toHaveText("Raga");
  expect(problems).toEqual([]);
}, 60_000);
