import { once } from "node:events";
import { createServer, type IncomingMessage } from "node:http";
import { json } from "node:stream/consumers";

import type { ProjectStatus } from "@repo/cloud-contract";
import { BuildManifest, encodeBuild } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { expect, it, onTestFinished } from "vitest";

import { openFolder, writeBuild } from "./run-command.ts";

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

async function school(active: ProjectStatus["previews"], loseReply = false) {
  let offered: string | undefined;
  const refused = () => Response.json({ _tag: "Refused", reason: "No access." }, { status: 409 });
  async function answer(request: IncomingMessage) {
    if (request.headers.authorization !== "Bearer approved") return refused();
    const { method, url } = request;
    const project = "/api/projects/school";
    if (method === "GET" && url === project + "/previews") return Response.json(active);
    if (method === "DELETE" && url?.startsWith(project + "/previews/")) {
      const id = url.slice((project + "/previews/").length);
      if (!active.some((preview) => preview.id === id)) return refused();
      active = active.filter((preview) => preview.id !== id);
      return new Response(null, { status: 204 });
    }
    if (method === "POST" && url === project + "/builds") {
      const { manifest } = Schema.decodeUnknownSync(Schema.Struct({ manifest: BuildManifest }))(
        await json(request),
      );
      const { build } = await Effect.runPromise(encodeBuild(manifest));
      offered = build;
      return Response.json({ build, missing: [] });
    }
    if (method === "PUT" && url === project + "/preview") {
      const { build } = Schema.decodeUnknownSync(Schema.Struct({ build: Schema.String }))(
        await json(request),
      );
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
  }
  const server = createServer((request, response) => {
    answer(request).then(
      async (reply) => {
        response.writeHead(reply.status, [...reply.headers].flat());
        response.end(await reply.text());
      },
      (error: Error) => response.destroy(error),
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => server[Symbol.asyncDispose]());
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing console port");
  const folder = await openFolder();
  await folder.write(
    ".config/pakshi/login.json",
    JSON.stringify({
      site: "http://127.0.0.1:" + address.port,
      token: "approved",
      grant: { project: "school", access: "preview" },
    }),
  );
  await folder.write("pakshi.json", JSON.stringify({ cloud: "school" }));
  await folder.write("package.json", JSON.stringify({ dependencies: { pakshi: "1.0.0" } }));
  return folder;
}

it("previews an existing build before launch and reports both host and source problems", async () => {
  const folder = await school([]);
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

it("leaves one discoverable preview if the server loses the creation reply", async () => {
  const folder = await school([], true);
  await writeBuild(folder);
  const attempt = await folder.pakshi("preview", "--prebuilt", "--json");
  expect(attempt.code).toBe(1);
  expect(JSON.parse(attempt.stdout)).toMatchObject({
    error: { code: "NotNow", message: expect.stringContaining("--list") },
  });
  const list = await folder.pakshi("preview", "--list", "--json");
  expect(JSON.parse(list.stdout)).toMatchObject({ previews: [{ id: first.id }] });
});

it("refuses an ambiguous end and lets the reviewer end the older build by ID", async () => {
  const { pakshi } = await school([second, first]);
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

it("ends the only active review and refuses a bare end when none remain", async () => {
  const { pakshi } = await school([first]);
  expect((await pakshi("preview", "--end")).stdout).toContain(first.id);
  const none = await pakshi("preview", "--end", "--json");
  expect(none.code).toBe(1);
  expect(JSON.parse(none.stdout)).toMatchObject({ error: { code: "Refused" } });
  expect(JSON.parse((await pakshi("preview", "--list", "--json")).stdout)).toEqual({
    previews: [],
  });
});

it("keeps the only review when given a partial ID or conflicting actions", async () => {
  const { pakshi } = await school([first]);
  for (const args of [["--end", "1"], ["--end", "--list"], ["--prebuilt", "--end"], [first.id]]) {
    const result = await pakshi("preview", ...args, "--json");
    expect(result.code).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({ error: { code: "Refused" } });
  }
  expect((await pakshi("preview", "--list")).stdout).toContain(first.id);
});
