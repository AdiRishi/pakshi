import { newDeployerKey } from "@repo/definition/hosting";
import { env, exports } from "cloudflare:workers";
import { expect, it, vi } from "vitest";

import { rows } from "../support/database.ts";
import { publishGuide } from "../support/guide.ts";
import { advanceTo, jobAttempts, onSite, openSite, siteOf } from "../support/studio.ts";
import { openDeployer, withKey } from "./deployer.ts";

const definition = siteOf({});

it("keeps the live release until the next one is activated", async () => {
  expect(await openSite(definition)).toBe(1);
  const { get, post } = await openDeployer();
  await post("/deploy/prepare", JSON.stringify(definition));
  const live = async () => (await get("/deploy/status")).json();
  expect(await live()).toMatchObject({
    version: "local",
    live: 1,
    staffScope: { required: false, capable: ["local"] },
  });
  await post("/deploy/activate", JSON.stringify({ release: 2 }));
  expect(await live()).toMatchObject({ version: "local", live: 2 });
});

it("takes no release that needs a module which it doesn't have", async () => {
  await openSite(definition);
  const { get, post } = await openDeployer();
  const follow = { id: "acme-follow", package: "acme-follow", options: {} };
  const next = { ...definition, modules: { follow } };
  const refused = await post("/deploy/prepare", JSON.stringify(next));
  expect(refused.status).toBe(422);
  expect(await refused.text()).toContain("the module acme-follow");
  expect(await (await get("/deploy/status")).json()).toMatchObject({ live: 1 });
});

it("says that nothing is live only when it knows that", async () => {
  const { get } = await openDeployer();
  expect(await (await get("/deploy/status")).json()).toMatchObject({ live: null });
  await openSite(definition);
  await rows("ALTER TABLE pakshi_releases RENAME COLUMN live_at TO was_live_at");
  expect((await get("/deploy/status")).status).toBe(500);
});

const asSite = (request: Request) =>
  exports.default({ props: { door: "site", release: 1 } }).fetch(request);

it("tells the site which Studio can frame it", async () => {
  const response = await asSite(new Request("https://runtime/studio-origin"));
  expect(await response.text()).toBe("https://studio.example");
});

it("serves queries and files through the site binding and refuses direct requests", async () => {
  const url = await publishGuide();
  const call = () =>
    new Request("https://runtime/call", {
      method: "POST",
      body: JSON.stringify({
        call: "data.count",
        input: { collection: "courses", language: "en", where: {} },
        visitor: null,
        extension: null,
        run: null,
        pressedBy: null,
        actor: "business",
      }),
    });
  expect(await (await asSite(call())).json()).toEqual({ ok: 0 });
  expect((await exports.default.fetch(call())).status).toBe(403);
  const file = () => new Request(new URL(url, "https://runtime"));
  expect(await (await asSite(file())).text()).toBe("%PDF-1.4");
  expect((await exports.default.fetch(file())).status).toBe(403);
  expect((await asSite(new Request("https://runtime/deploy/status"))).status).toBe(404);
});

it("tells a page what an address needs in one country, on the site and in Studio", async () => {
  await openSite(definition);
  const open = async (path: string, ask: typeof asSite) => {
    const response = await ask(new Request(`https://runtime/pakshi/addresses/${path}`));
    return response.ok ? response.json() : response.status;
  };
  const studio = (request: Request) => exports.default.fetch(request);
  expect(await open("IN", asSite)).toMatchObject({
    needs: ["line1", "city", "postcode", "region"],
    labels: { postcode: "PIN code" },
    regions: expect.arrayContaining([expect.objectContaining({ code: "MH", name: "Maharashtra" })]),
  });
  expect(await open("IN?language=fr", studio)).toMatchObject({
    labels: { postcode: "Code postal (PIN)" },
  });
  expect(await open("UK", asSite)).toBe(404);
});

it("takes orders only from somebody who can write into the database, and not for long", async () => {
  const guess = () =>
    exports.default.fetch(
      new Request("https://runtime/deploy/status", { headers: { Authorization: "Bearer guess" } }),
    );
  expect((await guess()).status).toBe(404);
  const { get } = await openDeployer();
  expect((await get("/deploy/status")).status).toBe(200);
  expect((await guess()).status).toBe(404);
  expect((await get("/deploy/status", { "Pakshi-Version": "another" })).status).toBe(404);
  const old = await newDeployerKey(Date.now() - 16 * 60_000);
  await env.FILES.put(old.file, "");
  expect((await withKey(old.key).get("/deploy/status")).status).toBe(404);
});

it.each([
  {
    problem: "unknown field",
    candidate: { ...definition, langauges: ["fr"] },
    reason: /langauges/u,
  },
  {
    problem: "invalid schedule",
    candidate: {
      ...definition,
      handlers: { ...definition.handlers, jobs: [{ name: "digest", cron: "every day" }] },
    },
    reason: /digest.*every day/u,
  },
])("identifies the $problem that blocked a release", async ({ candidate, reason }) => {
  const { post } = await openDeployer();
  const wrong = await post("/deploy/prepare", JSON.stringify(candidate));
  expect(wrong.status).toBe(422);
  expect(await wrong.json()).toMatchObject({ refused: expect.stringMatching(reason) });
});

it("returns 404 for sales and billing links on a site that has never taken payments", async () => {
  await openSite(definition);
  const checkout = "/pakshi/checkout/missing";
  for (const path of [
    checkout,
    "/pakshi/order/missing",
    "/pakshi/pay/missing",
    "/pakshi/subscriptions/missing",
    "/pakshi/invoices/missing",
    "/pakshi/invoices/zip/missing",
  ]) {
    const { status } = await onSite(path);
    expect({ path, status }).toEqual({ path, status: 404 });
  }
  const submitted = await onSite(checkout, {
    method: "POST",
    headers: { Origin: "https://site.example" },
    body: new URLSearchParams({ looks: "yes" }),
  });
  expect(submitted.status).toBe(404);
});

it("retries the failed run without repeating another job or losing the next day", async ({
  onTestFinished,
}) => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2030-01-07T08:00:00Z") });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const jobsDue = [
    { name: "daily", cron: "0 9 * * *" },
    { name: "flaky", cron: "30 9 * * *" },
  ];
  await openSite({ ...definition, handlers: { ...definition.handlers, jobs: jobsDue } });
  await advanceTo(Date.parse("2030-01-08T10:00:00Z"));
  const jobs = await jobAttempts();
  expect(jobs.map(({ handler }) => handler)).toEqual([
    "job:daily",
    "job:flaky",
    "job:flaky",
    "job:daily",
    "job:flaky",
  ]);
  const runs = jobs.map(({ run }) => run);
  expect(runs[1]).toBeTruthy();
  expect(runs[2]).toBe(runs[1]);
  expect(new Set(runs).size).toBe(4);
  const { get } = await openDeployer();
  expect(await (await get("/deploy/problems")).json()).toEqual({ problems: [] });
});
