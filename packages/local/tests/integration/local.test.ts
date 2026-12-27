import type { CallMessage } from "@repo/definition/wire";
import { runtimeWorker, startLocalRuntime, studioFiles } from "@repo/local";
import { createStaffClient } from "@repo/staff-client";
import { expect, it, type TestContext } from "vitest";

import { lookIn } from "../../src/look.ts";
import { school } from "./school.ts";

const worker = await runtimeWorker();
const address = "http://localhost:3000";

async function start(
  { onTestFinished }: TestContext,
  options: Partial<Pick<Parameters<typeof startLocalRuntime>[0], "site" | "studioFiles">> = {},
) {
  const runtime = await startLocalRuntime({
    worker,
    address,
    site: async () => new Response(null, { status: 404 }),
    ...options,
  });
  onTestFinished(() => runtime.stop());
  return runtime;
}

it("accepts sign-in only after activation and delivers branded mail locally", async (context) => {
  const runtime = await start(context);
  const email = "asha@home.example";
  const signIn = () =>
    runtime.ask(
      new Request(new URL("/pakshi/sign-in", address), {
        method: "POST",
        headers: { Origin: address },
        body: new URLSearchParams({ email, returnTo: "/courses" }),
      }),
    );
  expect((await signIn()).status).toBe(503);

  const { look } = lookIn(":root { --foreground: #893518; }");
  await runtime.use({
    ...school,
    look,
    accounts: { join: "anyone", signInWith: ["email"], fields: {} },
    email: { from: "hello@clay.example" },
  });
  expect((await signIn()).status).toBe(200);
  await runtime.settle();
  expect(await runtime.emails()).toMatchObject([
    { to: email, from: { name: "Clay School" }, html: expect.stringContaining("#893518") },
  ]);
});

it("delivers the morning register to the app at 9 am London time", async (context) => {
  const deliveries: unknown[] = [];
  const runtime = await start(context, {
    site: async (request) => {
      if (request.method !== "POST" || new URL(request.url).pathname !== "/pakshi/handle")
        return new Response(null, { status: 404 });
      deliveries.push(await request.json());
      return Response.json({ ok: null });
    },
  });
  const jobs = [{ name: "register", cron: "0 9 * * *" }];
  await runtime.use(
    { ...school, handlers: { ...school.handlers, jobs } },
    { now: new Date("2027-06-21T07:00:00Z") },
  );

  await runtime.advanceTo(new Date("2027-06-21T07:59:00Z"));
  expect(deliveries).toEqual([]);
  await runtime.advanceTo(new Date("2027-06-21T08:00:00Z"));
  expect(deliveries).toMatchObject([{ handler: "job:register" }]);
});

it("finds the published guide locally while its new title is still a draft", async (context) => {
  const runtime = await start(context);
  await runtime.use({
    ...school,
    collections: { guides: { made: "content", fields: { title: { kind: "text" } } } },
    search: { guides: ["title"] },
  });
  const staff = createStaffClient({ send: runtime.askAsStaff });
  const guide = { collection: "guides", id: "celadon" };
  const draft = {
    ...guide,
    language: "en",
    values: { title: "Celadon glaze" },
    seo: null,
    revision: null,
  };
  const { revision } = await staff.call("content.save_draft", draft);
  const published = await staff.call("content.publish", { ...guide, languages: ["en"], revision });
  await staff.call("content.save_draft", {
    ...draft,
    revision: published.revision,
    values: { title: "Secret glaze" },
  });
  await runtime.settle();

  const query: CallMessage = {
    call: "search.find",
    input: { words: "glaze", in: null, limit: 10, languages: null },
    visitor: { session: null, guest: null, preview: null, address: null },
    extension: null,
    run: null,
    pressedBy: null,
    actor: "visitor",
  };
  const result = await runtime.ask(
    new Request("https://runtime/call", { method: "POST", body: JSON.stringify(query) }),
  );
  expect(result.status).toBe(200);
  expect(await result.json()).toMatchObject({ ok: [{ entry: { title: "Celadon glaze" } }] });
});

it("opens Studio as owner only for the browser that followed the developer link", async (context) => {
  const runtime = await start(context, { studioFiles: studioFiles() });
  await runtime.use(school);
  const opened = await fetch(runtime.studio, { redirect: "manual" });
  const cookie = opened.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  expect(opened.status).toBe(303);
  const location = opened.headers.get("Location");
  expect.assert(location);
  const destination = new URL(location, runtime.url);
  expect(destination.href).toBe(new URL("/studio/", runtime.url).href);
  const page = await fetch(destination, { headers: { cookie } });
  expect(page.status).toBe(200);
  expect(page.headers.get("Content-Type")).toContain("text/html");
  expect(await page.text()).toMatch(/<script\b[^>]*\bsrc=/u);

  const who = (cookies: string) =>
    createStaffClient({
      send: (path, init) =>
        fetch(new URL(path, runtime.url), {
          ...init,
          headers: { Origin: new URL(runtime.url).origin, Cookie: cookies },
        }),
    }).call("staff.me", {});
  await expect(who("")).rejects.toMatchObject({ code: "signed_out" });
  await expect(who(cookie)).resolves.toMatchObject({ role: { id: "owner" } });
});
