import { cp, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import type { Installation } from "@repo/cloud-contract/installation";
import {
  installationSettings as template,
  templateDomain,
} from "@repo/cloud-contract/installation-settings";
import { packRuntime } from "@repo/cloud-contract/runtime";
import * as Effect from "effect/Effect";

import { HostedInput, namesFor, type InstallationSettings } from "./hosted-workers.ts";
import { readRuntime } from "./runtime.ts";

// A mark can be inside JSON, a quoted string or a template literal in the built Worker.
const insideString = (value: string) =>
  JSON.stringify(value)
    .slice(1, -1)
    .replaceAll("'", "\\u0027")
    .replaceAll("`", "\\u0060")
    .replaceAll("$", "\\u0024");

async function fillWebsite(site: string, installationSettings: InstallationSettings) {
  const marks = new Map<string, string>([
    [template.name, insideString(installationSettings.name)],
    [template.email, insideString(installationSettings.email)],
    [template.look.accent, insideString(installationSettings.look.accent)],
    [template.look.background, insideString(installationSettings.look.background)],
    [template.look.text, insideString(installationSettings.look.text)],
  ]);
  const { domains } = installationSettings;
  const replacement = JSON.stringify(domains === "anyone" ? domains : { domains });
  const rule = String.raw`\{\s*"?domains"?\s*:\s*\[\s*["'\x60]${RegExp.escape(templateDomain)}["'\x60]\s*\]\s*\}`;
  const names = Array.from(marks.keys(), (mark) => RegExp.escape(mark));
  const pattern = new RegExp([rule, ...names].join("|"), "gu");
  // The console puts this flag immediately before its name in both the Worker and definition.
  const protection = /"?turnstile"?\s*:\s*(?:true|!0)\s*,\s*(?="?name"?\s*:)/gu;
  let changedWorker = false;
  let changedDefinition = false;
  for (const name of await readdir(site, { recursive: true })) {
    if (name !== "definition.json" && !name.endsWith(".js")) continue;
    const file = join(site, name);
    const source = await readFile(file, "utf8");
    const configured = installationSettings.turnstile ? source : source.replace(protection, "");
    if (configured !== source) {
      if (name === "definition.json") changedDefinition = true;
      else changedWorker = true;
    }
    const filled = configured.replace(pattern, (mark) => marks.get(mark) ?? replacement);
    if (source !== filled) await writeFile(file, filled);
  }
  if (!installationSettings.turnstile && !(changedWorker && changedDefinition))
    throw new Error("The console build cannot preserve the existing sign-in policy.");
}

type Resources = Omit<Installation, keyof ReturnType<typeof namesFor>> & {
  readonly account: string;
};

/** Only the website and runtime assets need a private copy for each installation. */
export async function prepareHosted(
  folder: string,
  installationSettings: InstallationSettings,
  { account, ...resources }: Resources,
) {
  const source = join(import.meta.dirname, "hosted");
  const site = join(folder, "site");
  await cp(join(source, "site"), site, { recursive: true });
  await fillWebsite(site, installationSettings);
  const assets = join(folder, "assets");
  await mkdir(assets, { recursive: true });
  const runtime = await Effect.runPromise(Effect.provide(readRuntime, NodeServices.layer));
  const { about, files } = await Effect.runPromise(packRuntime(runtime));
  await writeFile(join(assets, "version.txt"), runtime.version);
  await writeFile(join(assets, "about.json"), about);
  await writeFile(join(assets, "files.json"), files);
  const input = HostedInput.make({
    account,
    installation: {
      approvedRuntimeAdditions: [],
      visitsWorker: null,
      ...resources,
      ...namesFor(resources.prefix),
    },
    installationSettings,
    engine: join(source, "engine/bundle/index.js"),
    edge: join(source, "edge/bundle/index.js"),
    assets,
  });
  return { site, input };
}
