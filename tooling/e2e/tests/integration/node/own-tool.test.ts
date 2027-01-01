import { execFile } from "node:child_process";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

import { fromPakshi, workerCompatibility } from "@repo/definition/hosting";
import { builtWorker } from "@repo/local";
import { Miniflare } from "miniflare";
import { expect, it, onTestFinished } from "vitest";

import { copySite, siteEnv, workspace } from "./dev-server";

const run = promisify(execFile);
const output = ".cloudflare/output/v1";

/** A module in the site's own folder. The Runtime refuses a release whose modules it doesn't have. */
const moduleFiles = {
  "src/visits/contract.ts": `
import { contract, operation } from "@pakshi/module/contract";
import * as Schema from "effect/Schema";

export const visits = contract("clinic-visits", {
  operations: {
    count: operation({ says: "How many came.", input: {}, output: Schema.Int, reads: true }),
  },
});
`,
  "src/visits/runtime.ts": `
import { defineModule } from "@pakshi/module/runtime";
import * as Effect from "effect/Effect";

import { visits } from "./contract";

export default defineModule(visits, {
  migrations: [],
  handlers: { count: () => Effect.succeed(3) },
});
`,
  "src/site.ts": `
import { siteModule } from "@pakshi/module";
import { defineSite, field, single } from "pakshi";

import type { visits } from "./visits/contract";

export const site = defineSite({
  name: "My site",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  modules: { visits: siteModule<typeof visits>({ id: "clinic-visits", package: "#visits" }) },
  data: {
    home: single({ path: "/", fields: { headline: field.text({ default: "Welcome" }) } }),
  },
});
`,
};

/** The starter, built for an owner who deploys it with a tool of their own, and its Runtime. */
async function openBuiltSite() {
  const site = await copySite("examples/starter", "tooling/e2e");
  for (const [path, code] of Object.entries(moduleFiles)) {
    await mkdir(dirname(join(site, path)), { recursive: true });
    await writeFile(join(site, path), code);
  }
  await mkdir(join(site, "public/assets"), { recursive: true });
  await writeFile(join(site, "public/assets/current.js"), "export {}");
  await writeFile(join(site, "public/_headers"), "/*\n  X-Frame-Options: DENY");
  const manifest = JSON.parse(await readFile(join(site, "package.json"), "utf8"));
  const imports = { "#visits/runtime": "./src/visits/runtime.ts" };
  await writeFile(join(site, "package.json"), JSON.stringify({ ...manifest, imports }));
  const node = async (cwd: string, ...args: readonly string[]) => {
    const { stdout, stderr } = await run(process.execPath, args, {
      cwd,
      // Without a way to sign in, so that nothing here can reach an account.
      env: {
        ...siteEnv,
        HOME: site,
        XDG_CONFIG_HOME: site,
        CLOUDFLARE_API_TOKEN: undefined,
        CI: "1",
      },
    });
    return stdout + stderr;
  };
  await writeFile(
    join(site, "pakshi.json"),
    JSON.stringify({
      account: "0123456789abcdef0123456789abcdef",
      name: "clinic",
      visitors: "oceania",
      address: "https://clinic.example",
      studio: "https://studio.clinic.example",
    }),
  );
  const workerConfig = async (folder: string) => {
    const config = await readFile(
      join(site, folder, output, "workers/default/worker.config.json"),
      "utf8",
    );
    return JSON.parse(config);
  };
  // Cloudflare refuses this name's bindings, so nobody uploads it over a site of `pakshi deploy`.
  await node(site, "node_modules/vite/bin/vite.js", "build");
  expect((await workerConfig(".")).name).not.toBe("clinic");
  const said = await node(site, join(workspace, "apps/cli/dist/index.js"), "runtime");
  expect(JSON.parse(await readFile(join(site, "pakshi.json"), "utf8"))).toMatchObject({
    name: "clinic",
    ownTool: true,
  });
  const cf = join(workspace, "apps/cli/node_modules/cf/bin/cf");
  const check = (folder: string) =>
    node(join(site, folder), cf, "deploy", "--prebuilt", "--dry-run");
  return { site, said, check, workerConfig };
}

it("lets an owner deploy both Workers with a tool of their own, and they find each other", async () => {
  const { site, said, check, workerConfig } = await openBuiltSite();
  expect(said).toContain("cf deploy --prebuilt");
  const assets = join(site, output, "workers/default/assets");
  const headers = await readFile(join(assets, "_headers"), "utf8");
  expect(headers).toContain("/*\n  X-Frame-Options: DENY");
  expect(headers).toContain("/assets/hashed/*");
  expect(headers).toContain("Cache-Control: public, max-age=31536000, immutable");
  expect(headers).not.toContain("/assets/*");
  expect(await readdir(join(assets, "assets/hashed"))).toContainEqual(
    expect.stringMatching(/-[\w-]+\.js$/u),
  );
  await check(".");
  await check(".pakshi/runtime");
  expect(await workerConfig(".")).toMatchObject({
    name: "clinic",
    env: {
      PAKSHI: { type: "worker", worker: "clinic-runtime", props: { door: "site" } },
      ASSETS: { type: "assets" },
      VERSION: { type: "version-metadata" },
    },
  });
  expect(await workerConfig(".pakshi/runtime")).toMatchObject({
    name: "clinic-runtime",
    env: {
      OBJECT: { type: "durable-object", worker: "clinic-runtime", exportName: "SiteObject" },
      FILES: { type: "r2", name: "clinic-files" },
      SITE: { type: "worker", worker: "clinic", props: { from: "pakshi" } },
    },
  });

  const miniflare = new Miniflare({
    cf: false,
    workers: [
      {
        config: {
          name: "clinic",
          ...workerCompatibility,
          manifest: await builtWorker(join(site, output)),
          env: { PAKSHI: { type: "worker", worker: "clinic-runtime", props: { door: "site" } } },
        },
      },
      {
        config: {
          name: "clinic-runtime",
          ...workerCompatibility,
          manifest: {
            ...(await builtWorker(join(site, ".pakshi/runtime", output))),
            mainModule: "worker.js",
          },
          exports: { SiteObject: { type: "durable-object", storage: "sqlite" } },
          env: {
            OBJECT: { type: "durable-object", worker: "clinic-runtime", exportName: "SiteObject" },
            FILES: { type: "r2", name: "clinic-files" },
            IMAGES: { type: "images" },
            SITE: { type: "worker", worker: "clinic", props: fromPakshi },
            FOLLOWS_SITE: { type: "text", value: "true" },
            SITE_ADDRESS: { type: "text", value: "https://clinic.example" },
            STUDIO_ADDRESS: { type: "text", value: "https://studio.clinic.example" },
          },
        },
      },
    ],
  });
  onTestFinished(() => miniflare.dispose());
  const visitor = await miniflare.getWorker("clinic");
  const page = await visitor.fetch("https://clinic.example/");
  expect([page.status, await page.text()]).toEqual([200, expect.stringContaining("<html")]);
  const release = await visitor.fetch("https://clinic.example/pakshi/release");
  expect(await release.json()).toEqual({ release: 1 });
  const wrangler = await readFile(join(site, ".pakshi/runtime/wrangler/wrangler.jsonc"), "utf8");
  expect(JSON.parse(wrangler)).toMatchObject({ name: "clinic-runtime", no_bundle: true });
}, 120_000);
