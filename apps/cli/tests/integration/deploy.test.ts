import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { json, text } from "node:stream/consumers";

import { Commit, type ProjectStatus, textOfCommit } from "@repo/cloud-contract";
import * as Schema from "effect/Schema";
import { expect, it } from "vitest";

import { captureSource } from "../../src/cloud/source/capture.ts";
import { hostedSchool, offer, project, refused } from "../hosted.ts";
import { writeBuildScript, writeBuild, type OnFinish } from "../run-command.ts";

const live = {
  release: 7,
  build: "a".repeat(32),
  since: new Date("2026-10-04T00:00:00Z"),
  hasSource: true,
  commit: "a".repeat(40),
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

const revision = Schema.Struct({ build: Schema.String, commit: Commit });

async function school(onTestFinished: OnFinish, { knownChanges = true, snapshot = true } = {}) {
  let status = initial;
  let offered: string | undefined;
  let page: string | undefined;
  const pages = new Map<string, string>();
  const host = {
    keepUploads: true,
    checking: false,
    sourceAvailable: true,
    finish: (source: typeof revision.Type): ProjectStatus => ({
      ...initial,
      live: { ...live, release: 8, ...source },
    }),
  };
  let tree: string;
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
    if (method === "POST" && url === project + "/source" && offered) {
      if (!host.sourceAvailable) return new Response("Unconfirmed");
      const text = textOfCommit({ tree, parent: null, seconds: 1, message: `Build ${offered}` });
      const commit = execFileSync("git", ["hash-object", "-t", "commit", "--stdin"], {
        input: text,
        encoding: "utf8",
      }).trim();
      return Response.json({ newest: { text, commit } });
    }
    if (method === "POST" && url === project + "/deploy") {
      const source = Schema.decodeUnknownSync(revision)(await json(request));
      if (source.build !== offered || !page || !pages.has(page)) return refused();
      status = host.finish(source);
      return new Response(null, { status: 204 });
    }
    return refused();
  });
  await writeBuild(folder);
  await folder.write(".gitignore", ".config/\n.cloudflare/\n");
  const output = join(folder.path, ".cloudflare/output/v1");
  const buildPage = async (content: string) => {
    await folder.write("src/site.ts", `export default ${JSON.stringify(content)}`);
    const finish = await captureSource(folder.path, "school");
    await folder.write(".cloudflare/output/v1/workers/default/assets/index.html", content);
    await finish(output, new Set());
    const git = (...args: string[]) =>
      execFileSync("git", ["-C", folder.path, ...args], { encoding: "utf8" }).trim();
    git("init", "--quiet");
    git("fetch", "--quiet", join(output, "source.bundle"), "refs/heads/source");
    tree = git("rev-parse", "FETCH_HEAD^{tree}");
  };
  if (snapshot) await buildPage("School");
  const deploy = () => folder.pakshi("deploy", "--prebuilt", "--json");
  const current = async () => {
    const result = await folder.pakshi("status", "--json");
    expect(result.code).toBe(0);
    return JSON.parse(result.stdout);
  };
  return { ...folder, host, deploy, current, pages, buildPage };
}

it("keeps the live release when a build fails despite stale output and uploads the corrected page on retry", async ({
  onTestFinished,
}) => {
  const folder = await school(onTestFinished);
  const { pakshi, current, pages } = folder;
  await writeBuildScript(folder, 'console.log("Missing timetable"); process.exit(1);');
  const attempt = await pakshi("deploy", "--json");
  expect(attempt.code).toBe(1);
  expect(attempt.stderr).toContain("Missing timetable");
  expect(JSON.parse(attempt.stdout)).toMatchObject({ error: { code: "BuildFailed" } });
  expect(pages.size).toBe(0);
  expect(await current()).toMatchObject({ live: { release: 7, build: live.build } });
  await folder.buildPage("Tuesday: Pottery");
  const retry = await folder.deploy();
  expect(retry.code).toBe(0);
  expect(JSON.parse(retry.stdout)).toMatchObject({
    address: initial.address,
    release: 8,
    changed: true,
    commit: expect.stringMatching(/^[a-f0-9]{40}$/u),
    sourceProblem: null,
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
  host.finish = (source) => ({ ...initial, refused: { ...source, reason } });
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

it("keeps the live release when prebuilt output lacks a source snapshot", async ({
  onTestFinished,
}) => {
  const { deploy, current } = await school(onTestFinished, { snapshot: false });
  const attempt = await deploy();
  expect(await current()).toMatchObject({ live: { release: 7 } });
  expect(attempt.code).toBe(1);
  expect(JSON.parse(attempt.stdout)).toMatchObject({
    error: { code: "Refused", message: expect.stringMatching(/snapshot.*rebuild/iu) },
  });
});

it("retries the same prebuilt release after the source service gives an unreadable reply", async ({
  onTestFinished,
}) => {
  const { deploy, current, host } = await school(onTestFinished);
  host.sourceAvailable = false;
  const attempt = await deploy();
  expect(attempt.code).toBe(1);
  expect(JSON.parse(attempt.stdout)).toMatchObject({
    error: { code: "Refused", message: expect.stringMatching(/confirm the source.*again/iu) },
  });
  expect(await current()).toMatchObject({ live: { release: 7 } });
  host.sourceAvailable = true;
  expect((await deploy()).code).toBe(0);
  expect(await current()).toMatchObject({ live: { release: 8, hasSource: true } });
});

it("doesn't claim success for another source revision of the same build", async ({
  onTestFinished,
}) => {
  const { deploy, current, host } = await school(onTestFinished);
  host.finish = ({ build }) => ({ ...initial, live: { ...live, build, release: 9 } });
  const attempt = await deploy();
  expect(attempt.code).toBe(1);
  expect(JSON.parse(attempt.stdout)).toMatchObject({
    error: {
      code: "Refused",
      message: expect.stringMatching(/different source revision.*pakshi status/u),
    },
  });
  expect(await current()).toMatchObject({ live: { release: 9, commit: live.commit } });
});
