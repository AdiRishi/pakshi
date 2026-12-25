import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, it, onTestFinished } from "vitest";

const program = fileURLToPath(new URL("../dist/index.js", import.meta.url));

/** Runs the built command in a new folder, without a way to sign in. */
async function pakshi(args: readonly string[], files: Readonly<Record<string, string>> = {}) {
  const folder = await mkdtemp(join(tmpdir(), "pakshi-cli-"));
  onTestFinished(() => rm(folder, { recursive: true }));
  for (const [name, text] of Object.entries(files)) await writeFile(join(folder, name), text);
  return new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
    const child = execFile(
      process.execPath,
      [program, ...args],
      { cwd: folder, env: { PATH: folder } },
      (_, stdout, stderr) => resolve({ code: child.exitCode, stdout, stderr }),
    );
    child.stdin?.end();
  });
}

it("says what to do outside a site's folder, in words and as JSON", async () => {
  const inWords = await pakshi(["deploy"]);
  expect(inWords).toMatchObject({ code: 1, stdout: "" });
  expect(inWords.stderr).toContain("npm create pakshi");
  const asJson = await pakshi(["deploy", "--json"]);
  expect(asJson).toMatchObject({ code: 1, stderr: "" });
  expect(JSON.parse(asJson.stdout)).toMatchObject({ error: { code: "NoSiteHere" } });
});

it("says how to sign in", async () => {
  const { code, stderr } = await pakshi(["status"], {
    "package.json": JSON.stringify({ dependencies: { pakshi: "1.0.0" } }),
    "pakshi.json": JSON.stringify({ account: "0".repeat(32), name: "shop" }),
  });
  expect(code).toBe(1);
  expect(stderr).toContain("CLOUDFLARE_API_TOKEN");
});
