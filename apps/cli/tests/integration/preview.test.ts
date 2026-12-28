import type { ProjectStatus } from "@repo/cloud-contract";
import { expect, it } from "vitest";

import { hostedSchool, offer, project, refused, requestedBuild } from "../hosted.ts";
import { writeBuild, type OnFinish } from "../run-command.ts";

const first = {
  id: "1".repeat(32),
  build: "a".repeat(32),
  address: "https://first.example",
  studio: "https://studio.first.example",
  runtime: "school-runtime",
  release: 1,
  until: new Date("2030-03-06T04:05:00Z"),
} satisfies ProjectStatus["previews"][number];
const second = {
  ...first,
  id: "2".repeat(32),
  build: "b".repeat(32),
  address: "https://second.example",
  studio: "https://studio.second.example",
};

async function school(
  onTestFinished: OnFinish,
  active: ProjectStatus["previews"],
  loseReply = false,
) {
  let offered: string | undefined;
  return hostedSchool(onTestFinished, "preview", async (request) => {
    const { method, url } = request;
    if (method === "GET" && url === project + "/previews") return Response.json(active);
    if (method === "DELETE" && url?.startsWith(project + "/previews/")) {
      const id = url.slice((project + "/previews/").length);
      if (!active.some((preview) => preview.id === id)) return refused();
      active = active.filter((preview) => preview.id !== id);
      return new Response(null, { status: 204 });
    }
    if (method === "POST" && url === project + "/builds") {
      const { build } = await offer(request);
      offered = build;
      return Response.json({ build, missing: [] });
    }
    if (method === "PUT" && url === project + "/preview") {
      const build = await requestedBuild(request);
      if (build !== offered) return refused();
      const review = { ...(active.length ? second : first), build };
      active = [review, ...active];
      if (loseReply) {
        loseReply = false;
        return new Response(null, { status: 503 });
      }
      return Response.json({ ...review, problem: "The site did not answer." });
    }
    return refused();
  });
}

it("previews an existing build before launch and reports both host and source problems", async ({
  onTestFinished,
}) => {
  const folder = await school(onTestFinished, []);
  await writeBuild(folder);
  const result = await folder.pakshi("preview", "--prebuilt", "--json");
  expect(result.code).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({
    id: first.id,
    address: first.address,
    studio: first.studio,
    until: "2030-03-06T04:05:00.000Z",
    build: expect.stringMatching(/^[a-f0-9]{32}$/u),
    release: 1,
    problem: "The site did not answer.",
    commit: null,
    sourceProblem: expect.stringContaining("snapshot"),
  });
});

it("leaves one discoverable preview if the server loses the creation reply", async ({
  onTestFinished,
}) => {
  const folder = await school(onTestFinished, [], true);
  await writeBuild(folder);
  const attempt = await folder.pakshi("preview", "--prebuilt", "--json");
  expect(attempt.code).toBe(1);
  expect(JSON.parse(attempt.stdout)).toMatchObject({
    error: { code: "NotNow", message: expect.stringContaining("--list") },
  });
  const list = await folder.pakshi("preview", "--list", "--json");
  expect(JSON.parse(list.stdout)).toMatchObject({ previews: [{ id: first.id }] });
});

it("refuses an ambiguous end and lets the reviewer end the older build by ID", async ({
  onTestFinished,
}) => {
  const { pakshi } = await school(onTestFinished, [second, first]);
  const attempt = await pakshi("preview", "--end", "--json");
  expect(attempt.code).toBe(1);
  expect(JSON.parse(attempt.stdout)).toMatchObject({
    error: { code: "Refused", message: expect.stringContaining("--list") },
  });
  const list = await pakshi("preview", "--list");
  expect(list.stdout).toContain(second.address);
  expect(list.stdout).toContain(`--end ${first.id}`);
  const done = await pakshi("preview", "--end", first.id, "--json");
  expect(JSON.parse(done.stdout)).toEqual({ ended: first.id });
  const remaining = await pakshi("preview", "--list", "--json");
  expect(JSON.parse(remaining.stdout)).toEqual({
    previews: [{ ...second, until: "2030-03-06T04:05:00.000Z" }],
  });
});

it("ends the only active review and refuses a bare end when none remain", async ({
  onTestFinished,
}) => {
  const { pakshi } = await school(onTestFinished, [first]);
  expect((await pakshi("preview", "--end")).stdout).toContain(first.id);
  const none = await pakshi("preview", "--end", "--json");
  expect(none.code).toBe(1);
  expect(JSON.parse(none.stdout)).toMatchObject({ error: { code: "Refused" } });
  expect(JSON.parse((await pakshi("preview", "--list", "--json")).stdout)).toEqual({
    previews: [],
  });
});

it("keeps the only review when given a partial ID or conflicting actions", async ({
  onTestFinished,
}) => {
  const { pakshi } = await school(onTestFinished, [first]);
  for (const args of [["--end", "1"], ["--end", "--list"], ["--prebuilt", "--end"], [first.id]]) {
    const result = await pakshi("preview", ...args, "--json");
    expect(result.code).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({ error: { code: "Refused" } });
  }
  expect((await pakshi("preview", "--list")).stdout).toContain(first.id);
});
