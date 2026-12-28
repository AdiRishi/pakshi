import { text } from "node:stream/consumers";

import type { ProjectStatus } from "@repo/cloud-contract";
import { expect, it } from "vitest";

import { hostedSchool, offer, project, refused, requestedBuild } from "../hosted.ts";
import { writeBuildScript, writeBuild, type OnFinish } from "../run-command.ts";

const live = {
  release: 7,
  build: "a".repeat(32),
  since: new Date("2026-10-04T00:00:00Z"),
  hasSource: true,
};
const initial: ProjectStatus = {
  name: "school",
  address: "https://school.example",
  studio: "https://studio.school.example",
  live,
  visitors: null,
  takenOffline: null,
  dataGoesAt: null,
  working: null,
  refused: null,
  restoring: false,
  rewind: null,
  notices: [],
  previews: [],
  missingKeys: [],
  earlier: [],
};

async function school(onTestFinished: OnFinish, { knownChanges = true } = {}) {
  let status = initial;
  let offered: string | undefined;
  let page: string | undefined;
  const pages = new Map<string, string>();
  const host = {
    keepUploads: true,
    checking: false,
    finish: (build: string): ProjectStatus => ({
      ...initial,
      live: { ...live, release: 8, build, hasSource: false },
    }),
  };
  const folder = await hostedSchool(onTestFinished, "production", async (request) => {
    const { method, url } = request;
    if (method === "GET" && url === project) {
      if (offered && host.checking) {
        host.checking = false;
        return Response.json({ ...initial, working: "Checking the timetable" });
      }
      return Response.json(status);
    }
    if (method === "POST" && url === project + "/plan")
      return Response.json({
        live: 7,
        steps: ["Update school"],
        required: [],
        payments: [],
        leftBehind: knownChanges ? { values: [], remarks: [], keptUntil: 0 } : null,
      });
    if (method === "POST" && url === project + "/builds") {
      const { manifest, build } = await offer(request);
      offered = build;
      page = manifest.assets.find((asset) => asset.path === "/index.html")?.hash;
      if (!page) return refused();
      return Response.json({ build, missing: pages.has(page) ? [] : [page] });
    }
    if (method === "PUT" && url === `${project}/builds/${offered}/files/${page}` && page) {
      const body = await text(request);
      if (host.keepUploads) pages.set(page, body);
      return new Response(null, { status: 204 });
    }
    if (method === "POST" && url === project + "/deploy") {
      const build = await requestedBuild(request);
      if (build !== offered || !page || !pages.has(page)) return refused();
      status = host.finish(build);
      return new Response(null, { status: 204 });
    }
    return refused();
  });
  await writeBuild(folder);
  const deploy = () => folder.pakshi("deploy", "--prebuilt", "--json");
  const current = async () => {
    const result = await folder.pakshi("status", "--json");
    expect(result.code).toBe(0);
    return JSON.parse(result.stdout);
  };
  return { ...folder, host, deploy, current, pages };
}

it("keeps the live release when a build fails despite stale output and uploads the corrected page on retry", async ({
  onTestFinished,
}) => {
  const folder = await school(onTestFinished);
  const { write, pakshi, current, pages } = folder;
  await writeBuildScript(folder, 'console.log("Missing timetable"); process.exit(1);');
  const attempt = await pakshi("deploy", "--json");
  expect(attempt.code).toBe(1);
  expect(attempt.stderr).toContain("Missing timetable");
  expect(JSON.parse(attempt.stdout)).toMatchObject({ error: { code: "BuildFailed" } });
  expect(pages.size).toBe(0);
  expect(await current()).toMatchObject({ live: { release: 7, build: live.build } });
  await write(
    "build.mjs",
    `
    import { writeFileSync } from "node:fs";
    writeFileSync(".cloudflare/output/v1/workers/default/assets/index.html", "Tuesday: Pottery");
  `,
  );
  const retry = await pakshi("deploy", "--json");
  expect(retry.code).toBe(0);
  expect(JSON.parse(retry.stdout)).toMatchObject({
    address: initial.address,
    release: 8,
    changed: true,
    commit: null,
    sourceProblem: expect.stringContaining("snapshot"),
  });
  expect([...pages.values()]).toEqual(["Tuesday: Pottery"]);
});

it("reports an incomplete upload and lets the operator retry the same build", async ({
  onTestFinished,
}) => {
  const { deploy, current, host, pages } = await school(onTestFinished);
  host.keepUploads = false;
  const attempt = await deploy();
  expect(attempt.code).toBe(1);
  expect(JSON.parse(attempt.stdout)).toMatchObject({
    error: { code: "NotNow", message: expect.stringContaining("again") },
  });
  expect(await current()).toMatchObject({ live: { release: 7, build: live.build } });
  host.keepUploads = true;
  const retry = await deploy();
  expect(retry.code).toBe(0);
  expect(JSON.parse(retry.stdout)).toMatchObject({ release: 8 });
  expect([...pages.values()]).toEqual(["School"]);
});

it("shows the host's rejection while the previous release stays live", async ({
  onTestFinished,
}) => {
  const { deploy, current, host } = await school(onTestFinished);
  const reason = "The school timetable returned HTTP 500.";
  host.finish = (build) => ({ ...initial, refused: { build, reason } });
  const attempt = await deploy();
  expect(attempt.code).toBe(1);
  expect(JSON.parse(attempt.stdout)).toMatchObject({ error: { code: "Refused", message: reason } });
  expect(await current()).toMatchObject({ live: { release: 7 }, refused: { reason } });
});

it("directs the operator to the winning release when another build goes live", async ({
  onTestFinished,
}) => {
  const { deploy, current, host } = await school(onTestFinished);
  const winner = { ...live, build: "b".repeat(32), release: 9 };
  host.checking = true;
  host.finish = () => ({ ...initial, live: winner });
  const attempt = await deploy();
  expect(attempt.code).toBe(1);
  expect(attempt.stderr).toContain("Checking the timetable");
  expect(JSON.parse(attempt.stdout)).toMatchObject({
    error: { code: "Refused", message: expect.stringContaining("pakshi status") },
  });
  expect(await current()).toMatchObject({ live: { release: 9, build: winner.build } });
});

it("requires confirmation for the named project when the host cannot assess data loss", async ({
  onTestFinished,
}) => {
  const { pakshi, pages } = await school(onTestFinished, { knownChanges: false });
  const deploy = (site: string) => pakshi("deploy", "--prebuilt", "--confirm", site, "--json");
  const wrong = await deploy("bakery");
  expect(wrong.code).toBe(1);
  expect(JSON.parse(wrong.stdout)).toMatchObject({
    error: {
      code: "NotConfirmed",
      message: expect.stringContaining("--prebuilt --confirm school"),
    },
  });
  expect(pages.size).toBe(0);
  const confirmed = await deploy("school");
  expect(confirmed.code).toBe(0);
  expect(JSON.parse(confirmed.stdout)).toMatchObject({ release: 8 });
});
