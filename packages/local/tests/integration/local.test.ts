import { freePort, runtimeWorker, startLocalRuntime, studioFiles } from "@repo/local";
import { createStaffClient } from "@repo/staff-client";
import { expect, it, type TestContext } from "vitest";

import { school } from "./school.ts";

const worker = await runtimeWorker();
const address = "http://localhost:3000";

async function start(
  { onTestFinished }: TestContext,
  options: Partial<
    Pick<
      Parameters<typeof startLocalRuntime>[0],
      "added" | "address" | "port" | "site" | "studioFiles"
    >
  > = {},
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

it("leaves the site's port available when Studio used it on the last run", async (context) => {
  const port = await freePort();
  const runtime = await start(context, { address: `http://localhost:${port}`, port });
  expect(new URL(runtime.studio).port).not.toBe(String(port));
});

it("leaves no server behind when workerd refuses a module, so a command can end", async (context) => {
  const servers = () =>
    process.getActiveResourcesInfo().filter((name) => name === "TCPServerWrap").length;
  const before = servers();
  // Node runs this while it loads a file, and workerd only while it answers a request.
  await expect(start(context, { added: "export default crypto.randomUUID();" })).rejects.toThrow(
    "failed to start",
  );
  expect(servers()).toBe(before);
});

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

  await runtime.use({
    ...school,
    look: { foreground: "#893518" },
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
