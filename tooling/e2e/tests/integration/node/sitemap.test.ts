import { createStaffClient } from "@repo/staff-client";
import { expect, it } from "vitest";

import { buildSite, openBuiltSite } from "../../node/built-site";

it("lists the site's public pages and translations, including addresses only the site knows", async () => {
  const { address, runtime } = await openBuiltSite(
    await buildSite({
      "src/site.ts": `
import { content, defineSite, field } from "pakshi";
export const site = defineSite({
  name: "Hill Lane Pottery",
  languages: ["en", "fr"],
  timeZone: "Europe/London",
  data: {
    courses: content({
      path: "/$language/classes/$slug",
      fields: { title: field.text({ translated: true }), slug: field.slug({ from: "title" }) },
    }),
  },
  pages: { signIn: "/welcome" },
  sitemap: ["/visits/open-day", "/fr/classes"],
});
`,
      "src/routes/index.tsx": `
import { createFileRoute } from "@tanstack/react-router";
export const Route = createFileRoute("/")({ component: () => <h1>Pottery</h1> });
`,
      "src/routes/$language.classes.tsx": `
import { createFileRoute } from "@tanstack/react-router";
export const Route = createFileRoute("/$language/classes")({ component: () => <h1>Classes</h1> });
`,
      "src/routes/visits.$day.tsx": `
import { createFileRoute } from "@tanstack/react-router";
export const Route = createFileRoute("/visits/$day")({ component: () => <h1>Visit us</h1> });
`,
      "src/routes/welcome.tsx": `
import { createFileRoute } from "@tanstack/react-router";
export const Route = createFileRoute("/welcome")({ component: () => <h1>Sign in</h1> });
`,
      "src/routes/bookings.tsx": `
import { createFileRoute, redirect } from "@tanstack/react-router";
export const Route = createFileRoute("/bookings")({
  beforeLoad: () => { throw redirect({ to: "/welcome" }); },
  component: () => <h1>My bookings</h1>,
});
`,
      "src/routes/search.tsx": `
import { createFileRoute } from "@tanstack/react-router";
export const Route = createFileRoute("/search")({
  head: () => ({ meta: [{ name: "robots", content: "noindex, follow" }] }),
  component: () => <h1>Search results</h1>,
});
`,
      "src/routes/feed.ts": `
import { createFileRoute } from "@tanstack/react-router";
export const Route = createFileRoute("/feed")({
  server: { handlers: { GET: () => new Response("News") } },
});
`,
    }),
  );
  const staff = createStaffClient({ send: runtime.askAsStaff });
  const course = { collection: "courses", id: "wheel" };
  const { revision } = await staff.call("content.save_draft", {
    ...course,
    language: "en",
    values: { title: "Throwing", slug: "throwing" },
    seo: null,
    revision: null,
  });
  await staff.call("content.publish", { ...course, languages: ["en"], revision });
  const response = await fetch(address + "/sitemap.xml", {
    headers: { Accept: "application/xml" },
  });
  const xml = await response.text();
  const locations = [...xml.matchAll(/<loc>(.*?)<\/loc>/gu)].map(([, path = ""]) => path);
  expect(locations.sort((a, b) => a.localeCompare(b))).toEqual([
    address + "/",
    address + "/en/classes",
    address + "/en/classes/throwing",
    address + "/fr/classes",
    address + "/visits/open-day",
  ]);
  expect(xml).toContain('hreflang="fr"');
});
