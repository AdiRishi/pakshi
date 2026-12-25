import type { SiteDefinition } from "@repo/definition";
import { env, exports } from "cloudflare:workers";
import { expect, it, vi } from "vitest";

const definition = (jobs: SiteDefinition["handlers"]["jobs"]): SiteDefinition => ({
  name: "A site",
  timeZone: "Europe/London",
  languages: ["en"],
  collections: {},
  pages: {},
  secrets: [],
  handlers: { events: [], jobs, actions: [], reports: [], workflows: [] },
});

const post = (path: string, body: string, token = "deployer") =>
  exports.default.fetch(
    new Request(`https://runtime${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body,
    }),
  );

async function deploy(...jobs: SiteDefinition["handlers"]["jobs"]) {
  const prepared = await post("/deploy/prepare", JSON.stringify(definition(jobs)));
  const { release } = await prepared.json<{ release: number }>();
  await post("/deploy/activate", JSON.stringify({ release }));
  return release;
}

it("keeps the live release until the next one is activated", async () => {
  expect(await deploy()).toBe(1);
  await post("/deploy/prepare", JSON.stringify(definition([])));
  const live = async () => {
    const answer = await exports.default.fetch(
      new Request("https://runtime/deploy/status", {
        headers: { Authorization: "Bearer deployer" },
      }),
    );
    return answer.json();
  };
  expect(await live()).toEqual({ version: "test", live: 1 });
  await post("/deploy/activate", JSON.stringify({ release: 2 }));
  expect(await live()).toEqual({ version: "test", live: 2 });
});

const asSite = (request: Request) => exports.SiteApi({ props: { release: 1 } }).fetch(request);

it("answers each address with its own routes only", async () => {
  await deploy();
  const guess = await post("/deploy/prepare", JSON.stringify(definition([])), "guess");
  expect(guess.status).toBe(404);
  const call = () =>
    new Request("https://runtime/call", {
      method: "POST",
      body: JSON.stringify({ call: "x", input: {}, visitor: null, extension: null, run: null }),
    });
  expect((await asSite(call())).status).toBe(200);
  expect((await exports.default.fetch(call())).status).toBe(404);
  const file = () => new Request("https://runtime/pakshi/files/none/photo.jpg");
  expect(await (await asSite(file())).text()).toBe("There is no such file.");
  expect(await (await exports.default.fetch(file())).text()).not.toBe("There is no such file.");
  const status = new Request("https://runtime/deploy/status", {
    headers: { Authorization: "Bearer deployer" },
  });
  expect((await asSite(status)).status).toBe(404);
});

it("says which property of a definition is wrong", async () => {
  const wrong = await post(
    "/deploy/prepare",
    JSON.stringify({ ...definition([]), langauges: ["fr"] }),
  );
  expect(wrong.status).toBe(422);
  expect(await wrong.json()).toMatchObject({ refused: expect.stringContaining("langauges") });
});

it("runs the site's jobs by the clock, and a failed one again", async () => {
  await deploy({ name: "daily", cron: "0 9 * * *" }, { name: "flaky", cron: "30 9 * * *" });
  await post("/simulation/advance", JSON.stringify({ to: Date.now() + 48 * 3_600_000 }));
  const seen = await (await env.SITE.fetch("https://site/seen")).json<string[]>();
  expect(seen.filter((handler) => handler === "job:daily")).toHaveLength(2);
  expect(seen.filter((handler) => handler === "job:flaky")).toHaveLength(2);
});

it("refuses a release with a schedule that nobody can read", async () => {
  const wrong = await post(
    "/deploy/prepare",
    JSON.stringify(definition([{ name: "digest", cron: "every day" }])),
  );
  expect(await wrong.json()).toMatchObject({
    refused: expect.stringContaining('The job "digest": "every day"'),
  });
});

it("logs why a request failed", async () => {
  await deploy();
  const log = vi.spyOn(console, "log");
  await env.DB.exec("DROP TABLE pakshi_migrations; CREATE VIEW pakshi_migrations AS SELECT 1 AS x");
  expect((await post("/deploy/prepare", JSON.stringify(definition([])))).status).toBe(500);
  expect(log.mock.calls.flat().join(" ")).toContain("A request failed");
});
