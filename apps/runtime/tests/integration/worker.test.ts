import type { SiteDefinition } from "@repo/definition";
import { env, exports } from "cloudflare:workers";
import { expect, it } from "vitest";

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

it("hides its deployment from everybody else, and calls from everybody but the site", async () => {
  expect((await post("/deploy/prepare", JSON.stringify(definition([])), "guess")).status).toBe(404);
  expect((await post("/call", JSON.stringify({ call: "site.run", input: {} }))).status).toBe(404);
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
