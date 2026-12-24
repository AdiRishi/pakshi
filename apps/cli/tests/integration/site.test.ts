import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

import { deploymentHeader, type lineSchema } from "@repo/cloud-contract";
import { forms, seal, seats } from "@repo/cloudflare-account";
import { encodeBuild } from "@repo/release-format";
import type { z } from "zod";

const cli = fileURLToPath(new URL("../../dist/index.js", import.meta.url));
const credential = "c".repeat(64);
const build = seal("walks", { modules: [forms()] });

/** A Pakshi Cloud with one project, `walks`, and an empty folder on the developer's machine. */
async function cloud(context: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "pakshi-cli-"));
  context.after(() => rmSync(home, { recursive: true, force: true }));
  const deployments: string[] = [];
  let deletions = 0;
  /** What the release service answers to a deployment. */
  let answer = "";
  const server = createServer((request, response) => {
    const { url, headers } = request;
    if (headers.authorization !== "Bearer " + credential) response.writeHead(401).end();
    else if (url === "/cloud/projects/walks/build") {
      response.setHeader(deploymentHeader, "1");
      response.end(encodeBuild(build));
    } else if (url === "/cloud/projects/walks/status")
      response.end(
        JSON.stringify({
          problems: [{ module: "email", for: "operator", message: "Set a sender." }],
          deployment: null,
        }),
      );
    else if (url === "/cloud/projects/walks/backup/mode") response.end('"production"');
    else if (url === "/cloud/projects/walks/backup/staff") response.end("[]");
    else if (url === "/cloud/projects/walks/backup/tables")
      response.end(JSON.stringify(["forms_submissions"]));
    else if (url === "/cloud/projects/walks/backup/database") {
      // The next deployment has finished in the meantime.
      response.setHeader(deploymentHeader, "2");
      response.end("CREATE TABLE forms_submissions(id TEXT PRIMARY KEY) STRICT;");
    } else if (url === "/cloud/auth/scopes")
      response.end(
        JSON.stringify({
          project: "walks",
          organization: "club",
          scopes: ["publish", "diagnose"],
          expiresAt: 1,
        }),
      );
    else if (url === "/cloud/projects/walks/deletion") {
      deletions++;
      response.end('{"progress":"Taking the site offline."}\n{"result":{"project":"walks"}}\n');
    } else if (url === "/cloud/projects/walks/deployments") {
      text(request).then((body) => {
        deployments.push(body);
        response.end(answer);
      }, assert.fail);
    } else response.writeHead(403, { "Content-Type": "text/plain" }).end("Missing permission.");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  context.after(() => server[Symbol.asyncDispose]());
  const address = server.address();
  assert(address instanceof Object);
  const origin = "http://127.0.0.1:" + address.port;

  async function pakshi(folder: string, ...args: string[]) {
    return run(folder, args);
  }

  async function run(folder: string, args: string[], settings: Record<string, string> = {}) {
    const child = execFile(process.execPath, [cli, ...args], {
      cwd: join(home, folder),
      env: {
        PATH: process.env.PATH,
        HOME: home,
        PAKSHI_CLOUD_ORIGIN: origin,
        PAKSHI_CLOUD_TOKEN: credential,
        ...settings,
      },
    });
    const output = { stdout: "", stderr: "" };
    child.stdout?.on("data", (chunk) => (output.stdout += chunk));
    child.stderr?.on("data", (chunk) => (output.stderr += chunk));
    const [code] = await once(child, "close");
    return { code, ...output };
  }
  return {
    home,
    pakshi,
    run,
    deployments,
    deletions: () => deletions,
    answers: (...lines: z.infer<typeof lineSchema>[]) => {
      answer = lines.map((line) => JSON.stringify(line) + "\n").join("");
    },
  };
}

await test("a pulled Cloud project stays linked, so the next command there needs no flags", async (context) => {
  const { home, pakshi } = await cloud(context);
  const pulled = await pakshi(".", "pull", "walks");
  assert.deepEqual(JSON.parse(pulled.stdout), { project: "walks", buildId: build.id });
  assert.equal(readFileSync(join(home, "walks/pakshi.config.ts"), "utf8"), "walks");
  const status = await pakshi("walks", "status");
  assert.equal(status.stderr, "Pakshi Cloud project walks\n");
  assert.equal(status.stdout, "For you (email): Set a sender.\n");
  assert.equal(status.code, 1);
});

await test("a command never guesses the host from half of a site's name", async (context) => {
  const { pakshi } = await cloud(context);
  await pakshi(".", "pull", "walks");
  const refused = async (message: RegExp, ...flags: string[]) => {
    const { code, stdout, stderr } = await pakshi("walks", "status", ...flags);
    assert.deepEqual({ code, stdout }, { code: 1, stdout: "" });
    assert.match(stderr, message);
  };
  await refused(/both --account-id and --name/u, "--name", "walks");
  await refused(/are for Pakshi Cloud/u, "--name=a", "--account-id=b", "--project=walks");
  const unlinked = await pakshi(".", "status");
  assert.match(unlinked.stderr, /--project[^]*--account-id and --name/u);
});

await test("a backup never pairs a build with the data of the next deployment", async (context) => {
  const { home, pakshi } = await cloud(context);
  const { code, stderr } = await pakshi(".", "backup", "saved", "--project=walks");
  assert.equal(code, 1);
  assert.match(stderr, /A new version went online during the backup/u);
  assert.equal(existsSync(join(home, "saved")), false);
});

await test("a saved build goes to the linked Cloud project, and shows each step and the result", async (context) => {
  const { home, run, deployments, answers } = await cloud(context);
  await run(".", ["pull", "walks"]);
  const saved = join(home, "walks/.pakshi/builds");
  mkdirSync(saved, { recursive: true });
  const save = (sealed: typeof build) => writeFileSync(join(saved, sealed.id), encodeBuild(sealed));
  save(build);
  const publish = (id: string, ...flags: string[]) =>
    run("walks", ["publish", id, ...flags], { PAKSHI_EMAIL_FROM: "club@example.com" });
  const result = {
    project: "walks",
    deployment: 1,
    staff: "https://cloud.example/projects/walks/staff/",
  };
  answers({ progress: "Uploading the Runtime." }, { result });
  const published = await publish(build.id);
  assert.deepEqual(JSON.parse(published.stdout), result);
  assert.equal(
    published.stderr,
    "Pakshi Cloud project walks\nUploading the Runtime.\nFor you (email): Set a sender.\n",
  );
  const settings = { PAKSHI_EMAIL_FROM: "club@example.com" };
  const header = JSON.stringify({ command: "deploy", simulated: false, settings }) + "\n";
  assert.equal(deployments[0], header + Buffer.from(encodeBuild(build)).toString());

  // Nothing leaves this machine if Cloud can't run it, or if a flag means nothing there.
  const foreign = seal("rides", { modules: [seats(8)] });
  save(foreign);
  assert.match((await publish(foreign.id)).stderr, /only runs Pakshi's own modules/u);
  assert.match((await publish(build.id, "--owner=lee@example.com")).stderr, /owns its Studio/u);
  assert.equal(deployments.length, 1);

  answers({ progress: "Uploading the Runtime." });
  const broken = await run("walks", ["rollback"]);
  assert.match(broken.stderr, /ended before the deployment did/u);
  assert.equal(broken.code, 1);
});

await test("a project is only deleted with its name, and its folder forgets it", async (context) => {
  const { pakshi, deletions } = await cloud(context);
  await pakshi(".", "pull", "walks");
  for (const confirm of [[], ["--confirm=rides"]]) {
    const { code, stderr } = await pakshi("walks", "destroy", ...confirm);
    assert.equal(code, 1);
    assert.match(stderr, /pakshi backup[^]*pass --confirm walks/u);
  }
  assert.equal(deletions(), 0);
  const deleted = await pakshi("walks", "destroy", "--confirm", "walks");
  assert.deepEqual(JSON.parse(deleted.stdout), { project: "walks", status: "destroyed" });
  assert.match(deleted.stderr, /Taking the site offline/u);
  assert.match((await pakshi("walks", "status")).stderr, /pakshi projects link/u);
});
