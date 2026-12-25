import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

import { installPacked, namedPackages } from "@repo/packaging/packed-copy";
import { expect, it } from "vitest";

const run = promisify(execFile);
const here = resolve(import.meta.dirname, "..");

const site = `
import { defineSite, field, records } from "pakshi";
import { RichText } from "pakshi/react";
import { createSiteWorker } from "pakshi/worker";

export const site = defineSite({
  name: "x", timeZone: "Europe/London", languages: ["en"],
  data: { notes: records({ fields: { text: field.text() } }) },
});
export const read = () => site.data.notes.list({ where: { text: "a" } });
const worker = createSiteWorker({ site, handler: { fetch: async () => Response.json(await read()) } });
const PAKSHI = { fetch: async () => Response.json({ ok: { items: [], nextCursor: null } }) };
const answer = await worker.fetch(new Request("https://x.example/"), { PAKSHI, PAKSHI_SECRET: "s" });
console.log(await answer.text(), typeof RichText);
`;

it("works outside this workspace, and names nothing that npm doesn't have", async () => {
  const neighbours = ["react", "@tanstack/react-router", "@types/node", "@types/react"];
  await using copy = await installPacked(here, neighbours);
  const { project, installed } = copy;

  expect(await namedPackages(installed)).toEqual([
    "@pakshi/cli",
    "@tanstack/react-router",
    "@tanstack/start-storage-context",
    "node:async_hooks",
    "node:crypto",
    "react",
  ]);

  const compilerOptions = {
    strict: true,
    exactOptionalPropertyTypes: true,
    module: "nodenext",
    target: "esnext",
    types: ["node"],
    noEmit: true,
  };
  await writeFile(join(project, "package.json"), JSON.stringify({ type: "module" }));
  await writeFile(join(project, "tsconfig.json"), JSON.stringify({ compilerOptions }));
  await writeFile(join(project, "site.ts"), site);
  await run(join(here, "node_modules/.bin/tsc"), ["-p", project]).catch(
    ({ stdout = "tsc didn't run." }: { stdout?: string }) => {
      throw new Error(stdout);
    },
  );
  const { stdout } = await run("node", ["site.ts"], { cwd: project });
  expect(stdout).toBe('{"items":[],"nextCursor":null} function\n');
}, 30_000);
