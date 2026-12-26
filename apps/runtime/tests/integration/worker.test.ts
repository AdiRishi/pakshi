import type { SiteDefinition } from "@repo/definition";
import { env, exports } from "cloudflare:workers";
import { expect, it, vi } from "vitest";

import { openDeployer } from "./deployer.ts";

const definition = (jobs: SiteDefinition["handlers"]["jobs"]): SiteDefinition => ({
  format: 4,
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
  expect(await live()).toMatchObject({ version: "test", live: 1 });
  await post("/deploy/activate", JSON.stringify({ release: 2 }));
  expect(await live()).toMatchObject({ version: "test", live: 2 });
});

it("says that nothing is live only when it knows that", async () => {
  const { get } = await openDeployer();
  expect(await (await get("/deploy/status")).json()).toMatchObject({ live: null });
  await deploy();
  await env.DB.exec("ALTER TABLE pakshi_releases RENAME COLUMN live_at TO was_live_at");
  expect((await get("/deploy/status")).status).toBe(500);
});

it("doesn't call a key wrong when it can't look it up", async () => {
  const { get } = await openDeployer();
  await env.DB.exec("ALTER TABLE pakshi_deployers RENAME COLUMN ends_at TO ended_at");
  expect((await get("/deploy/status")).status).toBe(503);
});

const asSite = (request: Request) =>
  exports.default({ props: { door: "site", release: 1 } }).fetch(request);
const asPlatform = (request: Request) =>
  exports.default({ props: { door: "platform" } }).fetch(request);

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
  expect((await exports.default.fetch(call())).status).toBe(404);
  const file = () => new Request("https://runtime/pakshi/files/none/photo.jpg");
  expect(await (await asSite(file())).text()).toBe("There is no such file.");
  expect(await (await exports.default.fetch(file())).text()).not.toBe("There is no such file.");
  expect((await asSite(new Request("https://runtime/deploy/status"))).status).toBe(404);
  const clock = () => new Request("https://runtime/clock", { method: "POST" });
  expect((await asPlatform(clock())).status).toBe(204);
  expect((await asSite(clock())).status).toBe(404);
  expect((await exports.default.fetch(clock())).status).toBe(404);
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
  await env.DB.exec("UPDATE pakshi_deployers SET ends_at = unixepoch() - 1");
  expect((await get("/deploy/status")).status).toBe(404);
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

it("runs the site's jobs by the clock, and a failed one again", async () => {
  await deploy({ name: "daily", cron: "0 9 * * *" }, { name: "flaky", cron: "30 9 * * *" });
  const { post } = await openDeployer();
  await post("/simulation/advance", JSON.stringify({ to: Date.now() + 48 * 3_600_000 }));
  const seen = await (await env.SITE.fetch("https://site/seen")).json<string[]>();
  expect(seen.filter((handler) => handler === "job:daily")).toHaveLength(2);
  expect(seen.filter((handler) => handler === "job:flaky")).toHaveLength(2);
});

it("tells Pakshi Cloud's queue when to bring a job again", async () => {
  await deploy();
  const deliver = async (handler: string) => {
    const job = { id: handler, name: "site.run", payload: { handler, input: {} } };
    const body = JSON.stringify({ job, attempts: 2, dead: false });
    const request = new Request("https://runtime/job", { method: "POST", body });
    return (await asPlatform(request)).json();
  };
  expect(await deliver("job:daily")).toEqual({ again: null });
  expect(await deliver("job:broken")).toEqual({ again: 40 });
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
  const log = vi.spyOn(console, "log");
  await env.DB.exec("DROP TABLE pakshi_migrations; CREATE VIEW pakshi_migrations AS SELECT 1 AS x");
  expect((await post("/deploy/prepare", JSON.stringify(definition([])))).status).toBe(500);
  expect(log.mock.calls.flat().join(" ")).toContain("A request failed");
});
