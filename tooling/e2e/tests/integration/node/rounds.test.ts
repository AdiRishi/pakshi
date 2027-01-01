import { type CallMessage, visitorCookieName } from "@repo/definition/wire";
import { createStaffClient } from "@repo/staff-client";
import { isObject } from "effect/Predicate";
import { expect, it } from "vitest";

import { buildSite, openBuiltSite } from "./built-site";

function coursesPage(cookie?: string) {
  const missing = new Set(["courses", "concerts", "forms.questions"]);
  if (cookie) missing.add("accounts.current");
  const late: string[] = [];
  const allAsked = Promise.withResolvers<void>();

  function hold(body: ArrayBuffer) {
    const { call, input }: CallMessage = JSON.parse(new TextDecoder().decode(body));
    const read = isObject(input) && typeof input.collection === "string" ? input.collection : call;
    if (missing.size === 0) late.push(read);
    if (missing.delete(read) && missing.size === 0) allAsked.resolve();
    return allAsked.promise;
  }

  async function open(address: string) {
    const visitor = cookie ? "Signed-in visitor" : "Guest";
    const headers = new Headers({ Accept: "text/html" });
    if (cookie) headers.set("Cookie", cookie);
    const signal = AbortSignal.timeout(10_000);
    let html: string;
    try {
      const page = await fetch(address, { headers, signal });
      expect(page.status).toBe(200);
      html = await page.text();
      expect(html).toContain("Courses:");
      expect(html).toContain("Instrument");
    } catch (error) {
      if (!signal.aborted || !missing.size) throw error;
      throw new Error(
        `${visitor} did not request ${[...missing].join(", ")} before the first answer`,
      );
    } finally {
      allAsked.resolve();
    }
    expect([...missing], `${visitor} skipped these reads`).toEqual([]);
    expect(late, `${visitor} needed another round`).toEqual([]);
    return html;
  }

  return { hold, open };
}

it("loads courses and staff questions in one round for guests and signed-in visitors", async () => {
  const files = {
    "src/site.ts": `
import { content, defineSite, field, form } from "pakshi";
export const site = defineSite({
  name: "Music school", timeZone: "Asia/Kolkata", languages: ["en"],
  accounts: { join: "anyone" }, email: { from: "teacher@school.example" },
  data: {
    concerts: content({ fields: { title: field.text() } }),
    courses: content({ fields: { title: field.text() } }),
    questions: form({ fields: { name: field.text() }, staffQuestions: true }),
  },
});
`,
    "src/pages.ts": `
import { query } from "pakshi";
import { site } from "./site";

export const lobby = query(async () => {
  const [account, concerts] = await Promise.all([
    site.accounts.current(),
    site.data.concerts.list({ limit: 1 }),
  ]);
  return { email: account?.email ?? "Guest", concert: concerts.items[0]?.title };
});
export const courses = query(() => site.data.courses.all({ orderBy: { publishedAt: "asc" } }));
`,
    "src/routes/__root.tsx": `
import { createRootRoute, Outlet } from "@tanstack/react-router";
import { lobby } from "../pages";
export const Route = createRootRoute({
  loader: () => lobby(),
  component: () => {
    const { email, concert } = Route.useLoaderData();
    return <html><body>{email}{concert}<Outlet /></body></html>;
  },
});
`,
    "src/routes/index.tsx": `
import { createFileRoute } from "@tanstack/react-router";
import { Form } from "pakshi/react";
import { courses } from "../pages";
export const Route = createFileRoute("/")({
  loader: () => courses(),
  component: () => (
    <main>
      <h1>Courses: {Route.useLoaderData().length}</h1>
      <Form to="questions" button={<button>Ask</button>} thanks="Asked">
        <input name="name" />
      </Form>
    </main>
  ),
});
`,
  };
  let page = coursesPage();
  const { address, runtime } = await openBuiltSite(await buildSite(files), (body) =>
    page.hold(body),
  );
  const staff = createStaffClient({ send: runtime.askAsStaff });
  await staff.call("records.save_questions", {
    collection: "questions",
    revision: null,
    questions: [{ id: "instrument", field: { kind: "text", label: "Instrument" } }],
  });
  expect(await page.open(address)).toContain("Guest");

  const { id } = await staff.call("accounts.create", {
    person: { email: "anu@home.example" },
    invite: false,
  });
  const session = visitorCookieName("session", new URL(address));
  page = coursesPage(`${session}=${await runtime.signIn(id)}`);
  expect(await page.open(address)).toContain("anu@home.example");
});
