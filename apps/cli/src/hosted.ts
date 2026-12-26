import { cp, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { organization } from "@repo/cloud-contract/organization";
import { packRuntime } from "@repo/cloud-contract/runtime";
import * as Effect from "effect/Effect";

import { hostedWorkers, type Organization } from "./hosted-workers.ts";
import { readRuntime } from "./runtime.ts";

// A mark can be inside JSON, a quoted string or a template literal in the built Worker.
const insideString = (value: string) =>
  JSON.stringify(value)
    .slice(1, -1)
    .replaceAll("'", "\\u0027")
    .replaceAll("`", "\\u0060")
    .replaceAll("$", "\\u0024");

async function fillWebsite(site: string, values: Organization) {
  const marks = new Map([
    [organization.name, insideString(values.name)],
    [organization.email, insideString(values.email)],
    [organization.look.accent, insideString(values.look.accent)],
    [organization.look.background, insideString(values.look.background)],
    [organization.look.text, insideString(values.look.text)],
    ...['"', "'", "`"].map(
      (quote) =>
        [
          quote + organization.domains[0] + quote,
          JSON.stringify(values.domains).slice(1, -1),
        ] as const,
    ),
  ]);
  const pattern = new RegExp([...marks.keys()].map((mark) => RegExp.escape(mark)).join("|"), "gu");
  for (const name of await readdir(site, { recursive: true })) {
    if (name !== "definition.json" && !name.endsWith(".js")) continue;
    const file = join(site, name);
    const source = await readFile(file, "utf8");
    const filled = source.replace(pattern, (mark) => marks.get(mark) ?? mark);
    if (source !== filled) await writeFile(file, filled);
  }
}

/** Makes a private copy for one installation. Only the public settings belong in its files. */
export async function prepareHosted(
  folder: string,
  values: Organization,
  settings: Parameters<typeof hostedWorkers>[0],
) {
  const source = join(import.meta.dirname, "hosted");
  const site = join(folder, "site");
  await cp(join(source, "site"), site, { recursive: true });
  await fillWebsite(site, values);
  const workers = hostedWorkers(settings, values);
  for (const name of ["engine", "edge"] as const) {
    const output = join(folder, name, ".cloudflare/output/v1");
    const worker = join(output, "workers/default");
    await cp(join(source, name), worker, { recursive: true });
    await writeFile(join(output, "config.json"), JSON.stringify(workers.config));
    await writeFile(join(worker, "worker.config.json"), JSON.stringify(workers[name]));
  }
  const assets = join(folder, "engine/.cloudflare/output/v1/workers/default/assets");
  await mkdir(assets, { recursive: true });
  const runtime = await Effect.runPromise(Effect.provide(readRuntime, NodeServices.layer));
  const { about, files } = await Effect.runPromise(packRuntime(runtime));
  await writeFile(join(assets, "version.txt"), runtime.version);
  await writeFile(join(assets, "about.json"), about);
  await writeFile(join(assets, "files.json"), files);
  return { site, engine: join(folder, "engine"), edge: join(folder, "edge") };
}
