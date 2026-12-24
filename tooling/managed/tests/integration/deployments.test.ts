import assert from "node:assert/strict";
import { once } from "node:events";
import { test, type TestContext } from "node:test";

import { projectService } from "@repo/cloud-releases";
import { bundle, email, media, seal } from "@repo/cloudflare-account";
import { encodeBuild } from "@repo/release-format";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { pakshiCloud } from "./cloud.ts";

const parse = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.JsonObject));

/** The release service of one project, as its container runs it. */
async function releaseService(context: TestContext, project: string) {
  const cloud = await pakshiCloud(context, [project]);
  const { url, operatorToken, projectKey, ...installation } = cloud.installed;
  const service = projectService(
    {
      PROJECT: project,
      CONTROL_URL: url,
      CLOUDFLARE_API_TOKEN: "token",
      OPERATOR_TOKEN: Redacted.value(operatorToken),
      PROJECT_KEY: Redacted.value(projectKey),
      INSTALLATION: JSON.stringify(installation),
    },
    bundle.runtimeSource,
  );
  service.server.listen(0, "127.0.0.1");
  await once(service.server, "listening");
  context.after(() => service.close());
  const address = service.server.address();
  assert(address instanceof Object);
  return {
    ...cloud,
    /** Sends a command and returns every line of the answer. */
    send: async (command: Schema.JsonObject, build: Uint8Array = new Uint8Array()) => {
      const response = await fetch(`http://127.0.0.1:${address.port}/`, {
        method: "POST",
        body: Buffer.concat([Buffer.from(JSON.stringify(command) + "\n"), build]),
      });
      return (await response.text())
        .split("\n")
        .filter(Boolean)
        .map((line) => parse(line));
    },
  };
}

await test("a customer deploys a build, deploys another and goes back, and keeps their settings", async (context) => {
  const { send, live, installed } = await releaseService(context, "walks");
  const [first, second] = ["calendar", "map"].map((page) => seal(page, { modules: [email] }));
  assert(first && second);
  const deploy = (build: typeof first, settings: Record<string, string>) =>
    send({ command: "deploy", simulated: false, settings }, encodeBuild(build));

  const refused = await deploy(first, {});
  assert.match(JSON.stringify(refused.at(-1)), /"error":"[^"]*PAKSHI_EMAIL_FROM/u);
  const lines = await deploy(first, { PAKSHI_EMAIL_FROM: "club@example.com" });
  assert.ok(lines.some((line) => line.progress === "Uploading the Runtime."));
  assert.partialDeepStrictEqual(lines.at(-1), {
    result: {
      project: "walks",
      buildId: first.id,
      site: "https://" + installed.address.replace("*", "walks") + "/",
      studio: installed.url + "/projects/walks/staff/studio/",
    },
  });
  await deploy(second, {});
  assert.equal((await live("walks")).build, second.id);
  await send({ command: "rollback", settings: {} });
  assert.equal((await live("walks")).build, first.id);
});

await test("a customer learns what an unexpected failure left behind, and nothing about the host", async (context) => {
  context.mock.method(console, "error", () => {});
  const { send, live, account, ...cloud } = await releaseService(context, "walks");
  const deploy = async (page: string) => {
    const build = seal(page, { modules: [media] });
    const lines = await send(
      { command: "deploy", simulated: true, settings: {} },
      encodeBuild(build),
    );
    return { id: build.id, answer: JSON.stringify(lines.at(-1)) };
  };
  const fail = (code: number, message: string) =>
    account.interrupt((request, path) =>
      request.method === "PUT" && path.includes("/scripts/walks-runtime-")
        ? Response.json({ success: false, errors: [{ code, message }] }, { status: 400 })
        : undefined,
    );
  let resume = fail(10999, "Namespace runtimes of account 0123 is broken.");
  const hidden = await deploy("map");
  assert.match(hidden.answer, /"error":"The release service failed/u);
  assert.doesNotMatch(hidden.answer, /0123/u);
  resume();
  // This one is about the customer's own code.
  resume = fail(10021, "Uncaught TypeError: plan is not a function");
  assert.match((await deploy("map")).answer, /plan is not a function/u);
  resume();

  let refused = 0;
  resume = cloud.interrupt(async (path, answer) =>
    path.endsWith("/schema/confirm") && !refused++
      ? new Response("Refused.", { status: 400 })
      : answer(),
  );
  const switched = await deploy("map");
  resume();
  assert.match(switched.answer, /The new release is live/u);
  assert.equal((await live("walks")).build, switched.id);
});
