import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

import type { StaffClient } from "pakshi/staff";

const run = promisify(execFile);

async function importFolder(collection: string, folder: string, { publish = false } = {}) {
  const cli = "node_modules/@pakshi/cli";
  const { bin }: { bin: { pakshi: string } } = JSON.parse(
    await readFile(`${cli}/package.json`, "utf8"),
  );
  const args = [resolve(cli, bin.pakshi), "import", collection, folder, "--local"];
  if (publish) args.push("--publish");
  await run(process.execPath, args);
}

async function localOwner(studio: string): Promise<Pick<StaffClient, "call">> {
  const session = await fetch(studio, { redirect: "manual" });
  const cookie = session.headers
    .getSetCookie()
    .map((part) => part.split(";")[0])
    .join("; ");
  if (!cookie) throw new Error("Couldn't open the local Studio as owner.");
  const origin = new URL(studio).origin;
  return {
    async call(call, input) {
      const response = await fetch(new URL("/staff/call", origin), {
        method: "POST",
        headers: { origin, cookie },
        body: JSON.stringify({ call, input }),
        redirect: "error",
      });
      const result = JSON.parse(await response.text());
      if ("ok" in result) return result.ok;
      throw new Error(`${call}: ${result.refused?.message ?? result.failed}`);
    },
  };
}

interface Addresses {
  site: string;
  studio: string;
}

export async function localStudio() {
  const { url } = JSON.parse(await readFile(".pakshi/runtime.json", "utf8"));
  if (!/^http:\/\/127\.0\.0\.1:\d+\/$/u.test(url)) throw new Error("Expected a local Runtime.");
  return `${url}simulation/studio`;
}

/** Run in a fresh copy of the example, after its development server prints both addresses. */
export async function seedExample({ site, studio }: Addresses) {
  if (!/^http:\/\/localhost:\d+\/?$/u.test(site) || studio !== (await localStudio()))
    throw new Error("Use the visitor and Studio addresses of this local example.");

  const { default: seed } = await import(pathToFileURL(resolve("demo/seed.mjs")).href);
  const staff = await localOwner(studio);
  const guide: { title: string; steps: string[] } = await seed({
    site,
    studio,
    staff,
    importFolder,
  });
  return guide;
}

if (import.meta.main) {
  const [, , site, studio] = process.argv;
  if (!site || !studio) throw new Error("Pass the visitor and Studio addresses.");
  console.log(JSON.stringify(await seedExample({ site, studio })));
}
