import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { siteFormat } from "@repo/definition";
import { addedModulesFile, noAddedModules } from "@repo/definition/hosting";
import type { Json } from "@repo/definition/wire";
import * as Effect from "effect/Effect";
import { expect, it, onTestFinished } from "vitest";

import { readBuild } from "../../src/index.ts";

const read = (directory: string) =>
  Effect.runPromise(readBuild(directory).pipe(Effect.provide(NodeServices.layer)));

const definition = {
  format: siteFormat,
  name: "Shop",
  timeZone: "Europe/London",
  languages: ["en"],
  collections: {},
  pages: {},
  secrets: [],
  handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
};

async function temporaryDirectory() {
  const directory = await mkdtemp(join(tmpdir(), "pakshi-build-"));
  onTestFinished(() => rm(directory, { recursive: true }));
  return directory;
}

async function viteBuild(home: string, changed: { readonly [property: string]: Json } = {}) {
  const directory = await temporaryDirectory();
  const files = {
    "config.json": "{}",
    "definition.json": JSON.stringify({ ...definition, ...changed }),
    [addedModulesFile]: noAddedModules,
    "workers/default/worker.config.json": JSON.stringify({
      name: "shop",
      compatibilityDate: "2026-12-01",
      compatibilityFlags: ["nodejs_compat"],
      env: {},
      manifest: { type: "partial", mainModule: "index.js", modules: {} },
    }),
    "workers/default/bundle/index.js": home,
    "workers/default/bundle/assets/page.js": "export {}",
    "workers/default/assets/_headers": "/*\n  X-Frame-Options: DENY",
    "workers/default/assets/assets/app.css": "body {}",
  };
  for (const [name, text] of Object.entries(files)) {
    await mkdir(dirname(join(directory, name)), { recursive: true });
    await writeFile(join(directory, name), text);
  }
  return directory;
}

it("keeps Worker rules private and identifies changes to the site code and assets", async () => {
  const build = await read(await viteBuild("export default {}"));
  expect(build).toMatchObject({ definition, main: "index.js" });
  expect(build.modules.map(({ name, content_type }) => [name, content_type])).toEqual([
    ["assets/page.js", "application/javascript+module"],
    ["index.js", "application/javascript+module"],
    ["_headers", "text/plain"],
  ]);
  expect(build.assets.map(({ path }) => path)).toEqual(["/assets/app.css"]);
  expect((await read(await viteBuild("export default {}"))).fingerprint).toBe(build.fingerprint);
  expect((await read(await viteBuild("export default 1"))).fingerprint).not.toBe(build.fingerprint);
  const changed = await viteBuild("export default {}");
  await writeFile(join(changed, "workers/default/assets/assets/app.css"), "body { color: blue }");
  expect((await read(changed)).fingerprint).not.toBe(build.fingerprint);
});

it("says what to do with a build from a newer version of Pakshi", async () => {
  await expect(read(await viteBuild("export default {}", { format: 99 }))).rejects.toThrow(
    "Update `@pakshi/cli`",
  );
});

it("names a property that it doesn't know, and doesn't deploy the site without it", async () => {
  const collections = {
    courses: { made: "content", fields: { price: { kind: "number", soldOut: true } } },
  };
  const build = await viteBuild("export default {}", { collections });
  await expect(read(build)).rejects.toThrow("collections.courses.fields.price.soldOut");
});

it("says what to do without a build", async () => {
  const directory = join(await temporaryDirectory(), "missing");
  await expect(read(directory)).rejects.toMatchObject({
    _tag: "BuildUnreadable",
    directory,
    message: expect.stringContaining("vite build"),
  });
});
