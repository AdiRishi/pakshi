import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { fromPakshi, workerCompatibility } from "@repo/definition/hosting";
import { builtWorker } from "@repo/local";
import { Miniflare } from "miniflare";
import { expect, it, onTestFinished } from "vitest";

import { copySite, siteEnv, workspace } from "./dev-server";

const run = promisify(execFile);
const output = ".cloudflare/output/v1";

/** The starter, built for an owner who deploys it with a tool of their own, and its Runtime. */
async function openBuiltSite() {
  const site = await copySite("examples/starter", "examples/starter");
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
  const nameOfBuild = async () => {
    const config = await readFile(join(site, output, "workers/default/worker.config.json"), "utf8");
    return JSON.parse(config).name;
  };
  // Cloudflare refuses this name's bindings, so nobody uploads it over a site of `pakshi deploy`.
  await node(site, "node_modules/vite/bin/vite.js", "build");
  expect(await nameOfBuild()).not.toBe("clinic");
  const said = await node(site, join(workspace, "apps/cli/dist/index.js"), "runtime");
  const cf = join(workspace, "apps/cli/node_modules/cf/bin/cf");
  const check = (folder: string) =>
    node(join(site, folder), cf, "deploy", "--prebuilt", "--dry-run");
  return { site, said, check };
}

it("lets an owner deploy both Workers with a tool of their own, and they find each other", async () => {
  const { site, said, check } = await openBuiltSite();
  expect(said).toContain("cf deploy --prebuilt");
  const [app, runtime] = [await check("."), await check(".pakshi/runtime")];
  for (const binding of ["env.PAKSHI (clinic-runtime)", "env.ASSETS", "env.VERSION"])
    expect(app).toContain(binding);
  for (const binding of ["env.OBJECT (SiteObject", "env.FILES (clinic-files)", "env.SITE (clinic)"])
    expect(runtime).toContain(binding);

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
