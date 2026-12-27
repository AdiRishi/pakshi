import { type SiteDefinition, siteFormat } from "@repo/definition";
import { newDeployerKey } from "@repo/definition/hosting";
import { env, exports } from "cloudflare:workers";
import { expect, it, vi } from "vitest";

import { rows } from "../support/database.ts";
import { onSite } from "../support/studio.ts";
import { openDeployer, withKey } from "./deployer.ts";

const definition = (jobs: SiteDefinition["handlers"]["jobs"]): SiteDefinition => ({
  format: siteFormat,
  name: "A site",
  timeZone: "Europe/London",
  languages: ["en"],
  collections: {},
  pages: {},
  secrets: [],
  handlers: { events: [], jobs, actions: [], reports: [], workflows: [] },
});

async function deploy(...jobs: SiteDefinition["handlers"]["jobs"]) {
  const { post } = await openDeployer();
  const prepared = await post("/deploy/prepare", JSON.stringify(definition(jobs)));
  const { release } = await prepared.json<{ release: number }>();
  await post("/deploy/activate", JSON.stringify({ release }));
  return release;
}

it("keeps the live release until the next one is activated", async () => {
  expect(await deploy()).toBe(1);
  const { get, post } = await openDeployer();
  await post("/deploy/prepare", JSON.stringify(definition([])));
  const live = async () => (await get("/deploy/status")).json();
  expect(await live()).toMatchObject({ version: "local", live: 1 });
  await post("/deploy/activate", JSON.stringify({ release: 2 }));
  expect(await live()).toMatchObject({ version: "local", live: 2 });
});

it("takes no release that needs a module which it doesn't have", async () => {
  await deploy();
  const { get, post } = await openDeployer();
  const follow = { id: "acme-follow", package: "acme-follow", options: {} };
  const next = { ...definition([]), modules: { follow } };
  const refused = await post("/deploy/prepare", JSON.stringify(next));
  expect(refused.status).toBe(422);
  expect(await refused.text()).toContain("the module acme-follow");
  expect(await (await get("/deploy/status")).json()).toMatchObject({ live: 1 });
});

it("says that nothing is live only when it knows that", async () => {
  const { get } = await openDeployer();
  expect(await (await get("/deploy/status")).json()).toMatchObject({ live: null });
  await deploy();
  await rows("ALTER TABLE pakshi_releases RENAME COLUMN live_at TO was_live_at");
  expect((await get("/deploy/status")).status).toBe(500);
});

const asSite = (request: Request) =>
  exports.default({ props: { door: "site", release: 1 } }).fetch(request);

it("tells the site which Studio can frame it", async () => {
  const response = await asSite(new Request("https://runtime/studio-origin"));
  expect(await response.text()).toBe("https://studio.example");
});

it("lets nobody through a door who only knows the address", async () => {
  await deploy();
  const call = () =>
    new Request("https://runtime/call", {
      method: "POST",
      body: JSON.stringify({
        call: "x",
        input: {},
        visitor: null,
        extension: null,
        run: null,
        pressedBy: null,
        actor: "business",
      }),
    });
  expect((await asSite(call())).status).toBe(200);
  expect((await exports.default.fetch(call())).status).toBe(403);
  const file = () => new Request("https://runtime/pakshi/files/none/photo.jpg");
  expect(await (await asSite(file())).text()).toBe("There is no such file.");
  expect(await (await exports.default.fetch(file())).text()).not.toBe("There is no such file.");
  expect((await asSite(new Request("https://runtime/deploy/status"))).status).toBe(404);
});

it("tells a page what an address needs in one country, on the site and in Studio", async () => {
  await deploy();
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

it("says which property of a definition is wrong", async () => {
  const { post } = await openDeployer();
  const wrong = await post(
    "/deploy/prepare",
    JSON.stringify({ ...definition([]), langauges: ["fr"] }),
  );
  expect(wrong.status).toBe(422);
  expect(await wrong.json()).toMatchObject({ refused: expect.stringContaining("langauges") });
});

it("returns 404 for sales and billing links on a site that has never taken payments", async () => {
  await deploy();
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

it("runs the site's jobs by the clock, and a failed one again", async () => {
  await deploy({ name: "daily", cron: "0 9 * * *" }, { name: "flaky", cron: "30 9 * * *" });
  const { post, get } = await openDeployer();
  await post("/simulation/advance", JSON.stringify({ to: Date.now() + 48 * 3_600_000 }));
  const seen = await (await env.SITE.fetch("https://site/seen")).json<string[]>();
  expect(seen.filter((handler) => handler === "job:daily")).toHaveLength(2);
  expect(seen.filter((handler) => handler === "job:flaky")).toHaveLength(2);
  expect(await (await get("/deploy/problems")).json()).toEqual({ problems: [] });
});

it("refuses a release with a schedule that nobody can read", async () => {
  const { post } = await openDeployer();
  const wrong = await post(
    "/deploy/prepare",
    JSON.stringify(definition([{ name: "digest", cron: "every day" }])),
  );
  expect(await wrong.json()).toMatchObject({
    refused: expect.stringContaining('The job "digest" has the schedule "every day"'),
  });
});

it("logs why a request failed", async () => {
  await deploy();
  const { post } = await openDeployer();
  const log = vi.spyOn(console, "error");
  await rows("DROP TABLE pakshi_migrations");
  await rows("CREATE VIEW pakshi_migrations AS SELECT 1 AS x");
  expect((await post("/deploy/prepare", JSON.stringify(definition([])))).status).toBe(500);
  expect(log.mock.calls.flat().join(" ")).toContain("A request failed");
});
