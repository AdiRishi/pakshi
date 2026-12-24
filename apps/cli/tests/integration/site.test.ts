import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

import { forms, seal } from "@repo/cloudflare-account";
import { encodeBuild } from "@repo/release-format";

const cli = fileURLToPath(new URL("../../dist/index.js", import.meta.url));
const credential = "c".repeat(64);
const build = seal("walks", { modules: [forms()] });

/** A Pakshi Cloud with one project, `walks`, and an empty folder on the developer's machine. */
async function cloud(context: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "pakshi-cli-"));
  context.after(() => rmSync(home, { recursive: true, force: true }));
  const server = createServer(({ url, headers }, response) => {
    if (headers.authorization !== "Bearer " + credential) response.writeHead(401).end();
    else if (url === "/cloud/projects/walks/build") response.end(encodeBuild(build));
    else if (url === "/cloud/projects/walks/status")
      response.end(
        JSON.stringify({
          problems: [{ module: "email", for: "operator", message: "Set a sender." }],
        }),
      );
    else response.writeHead(403, { "Content-Type": "text/plain" }).end("Missing permission.");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  context.after(() => server[Symbol.asyncDispose]());
  const address = server.address();
  assert(address instanceof Object);
  const origin = "http://127.0.0.1:" + address.port;

  async function pakshi(folder: string, ...args: string[]) {
    const child = execFile(process.execPath, [cli, ...args], {
      cwd: join(home, folder),
      env: {
        PATH: process.env.PATH,
        HOME: home,
        PAKSHI_CLOUD_ORIGIN: origin,
        PAKSHI_CLOUD_TOKEN: credential,
      },
    });
    const text = { stdout: "", stderr: "" };
    child.stdout?.on("data", (chunk) => (text.stdout += chunk));
    child.stderr?.on("data", (chunk) => (text.stderr += chunk));
    const [code] = await once(child, "close");
    return { code, ...text };
  }
  return { home, pakshi };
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
