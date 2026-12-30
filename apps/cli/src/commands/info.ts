import { findPackageJSON } from "node:module";
import { dirname, join, relative, resolve } from "node:path";

import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SemVer from "effect/SemVer";
import * as SemVerRange from "effect/SemVerRange";

import { version } from "../../package.json" with { type: "json" };
import { inspect } from "../inspection.ts";
import type { Answer } from "../output.ts";
import { localTarget, type Manifest, missingOrigin, readManifest } from "../project.ts";

const installed = Effect.fnUntraced(function* (name: string, manifest: Manifest, issues: string[]) {
  const fs = yield* FileSystem.FileSystem;
  const file = yield* Effect.try(() => findPackageJSON(name, resolve("package.json"))).pipe(
    Effect.orElseSucceed(() => undefined),
  );
  const pkg = Schema.Struct({ name: Schema.Literal(name), version: Schema.SemVerFromString });
  const read =
    file &&
    (yield* fs.readFileString(file).pipe(
      Effect.flatMap(Schema.decodeEffect(Schema.fromJsonString(pkg))),
      Effect.orElseSucceed(() => null),
    ));
  if (!read) {
    issues.push(`Can't read the installed version of ${name}.`);
    return null;
  }
  const declared = manifest.dependencies?.[name] ?? manifest.devDependencies?.[name];
  if (!declared) issues.push(`package.json doesn't list ${name}.`);
  else {
    const range = Schema.decodeOption(Schema.SemVerRangeFromString)(declared);
    if (Option.isSome(range) && !SemVerRange.matches(range.value, read.version))
      issues.push(`The installed version of ${name} doesn't match package.json.`);
  }
  return { folder: dirname(file), version: SemVer.format(read.version) };
});

const releases = {
  organization:
    "A member of the organization with release access deploys the site on Pakshi Cloud.",
  app: "The app's own release process controls deployment and rollback in the owner's Cloudflare account.",
  owner: "The owner or a delegate releases the site with Pakshi in the owner's Cloudflare account.",
};

export const info = Effect.fnUntraced(function* () {
  const manifest = yield* readManifest;
  const fs = yield* FileSystem.FileSystem;
  const issues: string[] = [];
  const sdk = yield* installed("pakshi", manifest, issues);
  const cli = yield* installed("@pakshi/cli", manifest, issues);
  if (sdk && cli && sdk.version !== cli.version)
    issues.push("The installed SDK and CLI versions differ. Use the same release for both.");
  if (cli && cli.version !== version)
    issues.push("The running CLI differs from the project's CLI.");

  const project = yield* Effect.option(localTarget);
  if (Option.isNone(project)) issues.push("Can't read pakshi.json. Check its settings.");
  else if (!project.value)
    issues.push("No pakshi.json. Confirm the destination with the owner before release.");
  const target = Option.getOrNull(project);
  const destination =
    target && ("origin" in target || "cloud" in target)
      ? { origin: target.origin ?? null, cloud: target.cloud ?? null }
      : null;
  if (destination && !destination.origin) issues.push(missingOrigin);
  if (destination && !destination.cloud)
    issues.push(
      "Sign in with `npx pakshi login`, then choose a project with `npx pakshi link <project>`.",
    );
  if (target && !destination && !target.account)
    issues.push("Set the account in pakshi.json before releasing the app.");
  const release = !target ? null : destination ? "organization" : target.ownTool ? "app" : "owner";
  const hosting = !release ? null : release === "organization" ? "cloud" : "standalone";

  const inspection = yield* Effect.sync(inspect);
  const framework = inspection?.framework ?? null;
  const site = inspection?.site;
  const modules = site ? [...site.features, ...site.added] : null;
  if (!inspection) issues.push("Couldn't finish local inspection.");
  else if (!framework)
    issues.push("Can't identify the framework from the local build configuration.");
  if (!site)
    issues.push(
      (yield* fs.exists("src/site.ts"))
        ? "Can't read the site definition in src/site.ts."
        : "Missing src/site.ts.",
    );

  const guides: string[] = [];
  if (sdk) {
    const pages = new Set(["limits", "reference", "testing", "deploy"]);
    if (release === "organization") pages.add("organizations");
    if (release === "app") pages.add(framework === "Wrangler" ? "worker" : "existing-app");
    if (site?.added.length) pages.add("install-module");
    for (const name of site?.features ?? []) pages.add(name === "webhooks" ? "webhooks-out" : name);
    for (const kind of site?.collections ?? [])
      pages.add({ content: "content", form: "forms", single: "singles", records: "records" }[kind]);
    for (const path of ["llms.txt", ...Array.from(pages, (page) => `docs/${page}.md`)]) {
      const file = join(sdk.folder, path);
      if (yield* fs.exists(file)) guides.push(relative(".", file).replaceAll("\\", "/"));
      else issues.push(`The installed SDK is missing ${path}.`);
    }
  }

  const versions = { sdk: sdk?.version ?? null, cli: cli?.version ?? null, runningCli: version };
  const lines = [
    `Installed SDK  ${versions.sdk ?? "unknown"}`,
    `Installed CLI  ${versions.cli ?? "unknown"}`,
    `Running CLI    ${version}`,
    `Framework      ${framework ?? "unknown"}`,
    `Modules        ${modules === null ? "unknown" : modules.join(", ") || "none"}`,
    "",
    release ? releases[release] : "Hosting and release responsibility are unknown.",
    ...(destination
      ? [
          `Console        ${destination.origin ?? "unknown"}`,
          `Project        ${destination.cloud ?? "unknown"}`,
        ]
      : []),
    ...issues,
    ...(guides.length ? ["", "Installed guides", ...guides] : []),
  ];
  return {
    text: lines.join("\n"),
    data: { versions, framework, modules, hosting, release, destination, guides, issues },
  } satisfies Answer;
});
