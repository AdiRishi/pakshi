import { execFile } from "node:child_process";
import {
  cp,
  mkdir,
  mkdtempDisposable,
  readdir,
  readFile,
  symlink,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

import { workerCompatibility } from "@repo/definition/hosting";
import { builtWorker } from "@repo/local";
import { Miniflare } from "miniflare";
import { aroundAll, expect, it } from "vitest";
import zod from "zod/package.json" with { type: "json" };

import { openBuiltSite } from "./built-site";
import { type OnCleanup, siteEnv as env, startDevWithCleanup, workspace } from "./dev-server";

const run = promisify(execFile);
const canary = "secret-that-must-stay-on-this-computer";

const siteCode = `
import { content, defineSite, field, single } from "pakshi";

export const site = defineSite({
  name: "My club",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  email: { from: "hello@club.example" },
  accounts: { join: "anyone" },
  secrets: ["WEATHER_KEY", "SMS_KEY"],
  data: {
    home: single({ path: "/", fields: { headline: field.text({ default: "Welcome" }) } }),
    news: content({
      path: "/news/$slug",
      fields: { title: field.text(), slug: field.slug({ from: "title" }), body: field.richText() },
    }),
  },
});
`;
const weatherRoute = `
import { createFileRoute } from "@tanstack/react-router";

import { site } from "../site";

export const Route = createFileRoute("/weather")({
  server: { handlers: { GET: () => new Response(site.secrets.WEATHER_KEY) } },
});
`;
/** With a package of its own, which Vite finds when it starts. */
const reminders = `
import { z } from "zod";

import { site } from "../site";

site.workflow("remind", { input: {}, run: async () => void z.string() });
`;

let starter: string;

/** Makes a site as `npm create pakshi` does, with the packages as npm would get them. */
aroundAll(async (runSuite) => {
  // Beside pnpm's store, so that it links the files of the packages instead of copying them.
  const cache = join(homedir(), ".cache");
  await mkdir(cache, { recursive: true });
  await using folder = await mkdtempDisposable(join(cache, "pakshi-installed-"));
  const pack = async (source: string) => {
    const { stdout, stderr } = await run(
      "pnpm",
      ["pack", "--json", "--pack-destination", folder.path],
      {
        cwd: join(workspace, source),
        env: { ...env, CLOUDFLARE_API_TOKEN: canary },
      },
    );
    expect(stdout + stderr).not.toContain(canary);
    const { filename }: { filename: string } = JSON.parse(stdout);
    return filename;
  };
  const [create, pakshi, cli, module] = await Promise.all([
    pack("apps/create-pakshi"),
    pack("packages/pakshi"),
    pack("apps/cli"),
    pack("packages/pakshi-module"),
  ]);
  await run("tar", ["-xf", create], { cwd: folder.path });
  await run(process.execPath, ["package/index.js", "my-club", "--no-install"], {
    cwd: folder.path,
    env: { ...env, npm_config_user_agent: "pnpm" },
  });
  starter = join(folder.path, "my-club");
  const path = join(starter, "package.json");
  const manifest: {
    dependencies: Record<string, string>;
    devDependencies: Record<string, string>;
  } = JSON.parse(await readFile(path, "utf8"));
  manifest.dependencies.pakshi = pakshi;
  manifest.devDependencies["@pakshi/cli"] = cli;
  manifest.devDependencies["@pakshi/module"] = module;
  manifest.dependencies.zod = zod.version;
  await writeFile(path, JSON.stringify(manifest));
  await run("pnpm", ["install", "--prefer-offline"], { cwd: starter });
  await runSuite();
}, 120_000);

async function newSite(onCleanup: OnCleanup) {
  const site = await mkdtempDisposable(join(dirname(starter), "site-"));
  onCleanup(() => site.remove());
  // Share pnpm's packages, but keep Vite's caches in each site's own node_modules.
  const packages = join(starter, "node_modules/.pnpm");
  await cp(starter, site.path, {
    recursive: true,
    verbatimSymlinks: true,
    filter: (path) => path !== packages,
  });
  await symlink(packages, join(site.path, "node_modules/.pnpm"));
  return site.path;
}

const command = (site: string, ...args: readonly string[]) =>
  run(process.execPath, [join(site, "node_modules/@pakshi/cli/index.js"), ...args], {
    cwd: site,
    env,
  });

it("checks and builds a new site, and has the command", async ({ onTestFinished }) => {
  const site = await newSite(onTestFinished);
  const { stdout } = await command(site, "--help");
  expect(stdout).toContain("Build the site and put it online");
  await run("pnpm", ["run", "check"], { cwd: site, env });
  await run("pnpm", ["run", "build"], { cwd: site, env });
  const output = join(site, ".cloudflare/output/v1/definition.json");
  expect(JSON.parse(await readFile(output, "utf8"))).toMatchObject({ name: "My site" });
}, 60_000);

it("shows emails and missing secrets during development, and takes an import", async ({
  onTestFinished,
}) => {
  const site = await newSite(onTestFinished);
  await writeFile(join(site, "src/site.ts"), siteCode);
  await writeFile(join(site, "src/routes/weather.ts"), weatherRoute);
  await writeFile(join(site, ".dev.vars"), "WEATHER_KEY=sunny\n");
  await mkdir(join(site, "src/handlers"));
  await writeFile(join(site, "src/handlers/reminders.ts"), reminders);
  await mkdir(join(site, "old"));
  const entry = { fields: { title: "Storm", body: "<p>Rain.</p>" }, oldAddresses: ["/7.html"] };
  await writeFile(join(site, "old/storm.json"), JSON.stringify(entry));

  const { address, see, printed } = await startDevWithCleanup(onTestFinished, site);
  await see(/SMS_KEY=\.\.\./u);
  expect(printed()).not.toContain("WEATHER_KEY=");
  expect(await (await fetch(`${address}/weather`)).text()).toBe("sunny");

  await fetch(`${address}/pakshi/sign-in`, {
    method: "POST",
    headers: { Origin: address },
    body: new URLSearchParams({ email: "asha@example.com" }),
    redirect: "manual",
  });
  await see(/Email to asha@example\.com\n +Subject: \d{4} \d{4} is your code/u);

  await command(site, "import", "news", "old", "--local", "--publish");
  const old = await fetch(`${address}/7.html`, { redirect: "manual" });
  expect(old.status).toBe(301);
  expect(old.headers.get("Location")).toBe(`${address}/news/storm`);
}, 60_000);

it.for([
  {
    prefix: "acme",
    name: "Acme",
    domains: ["acme.example", "acme.co.uk"],
    email: "hello@mail.acme.example",
    look: { accent: "#365012", background: "#fefefe", text: "#202020" },
  },
  {
    prefix: "arts",
    name: 'L\'Art "Bleu" `${Paris}`',
    domains: ["arts.example"],
    email: "mail@post.arts.example",
    look: { accent: "#125678", background: "#ffffff", text: "#111111" },
  },
])(
  "starts the hosted Workers for $prefix from the installed command",
  { timeout: 60_000 },
  async (organization, { onTestFinished }) => {
    const site = await newSite(onTestFinished);
    const cli = join(site, "node_modules/@pakshi/cli");
    const { prefix, name, domains, email, look } = organization;
    const settings = {
      prefix,
      account: "0123456789abcdef0123456789abcdef",
      directory: "0123456789abcdef0123456789abcdef",
      sitesDomain: `${prefix}-sites.example`,
      domainsZone: null,
    };
    const { prepareHosted } = await import(`${cli}/hosted.js`);
    const prepared: { site: string; engine: string; edge: string } = await prepareHosted(
      join(site, prefix),
      { ...organization, administrator: canary },
      { ...settings, token: canary },
    );
    const entries = await readdir(join(site, prefix), {
      recursive: true,
      withFileTypes: true,
    });
    for (const file of entries.filter((entry) => entry.isFile())) {
      const path = join(file.parentPath, file.name);
      expect((await readFile(path)).includes(canary)).toBe(false);
    }
    const output = prepared.site;
    const { definition, address, runtime } = await openBuiltSite({
      output,
      onCleanup: onTestFinished,
      assets: join(output, "workers/default/assets"),
      worker: await readFile(join(cli, "local-worker.js"), "utf8"),
      secrets: {
        ADMINISTRATOR: `ada@${prefix}.example`,
        SITES_DOMAIN: settings.sitesDomain,
      },
    });
    expect(definition).toEqual(JSON.parse(await readFile(join(output, "definition.json"), "utf8")));
    expect(definition).toMatchObject({
      name: `Pakshi at ${name}`,
      accounts: { join: { domains } },
      email: { from: `Pakshi at ${name} <${email}>` },
      pages: { look },
    });
    const page = await fetch(`${address}/sign-in`, { headers: { Origin: address } });
    expect(await page.text()).toContain(
      `The sites of ${name.replaceAll("'", "&#x27;").replaceAll('"', "&quot;")}`,
    );
    await runtime.settle();
    expect(await runtime.emails()).toContainEqual(
      expect.objectContaining({
        from: { name: `Pakshi at ${name}`, address: email },
        html: expect.stringContaining(look.background),
      }),
    );

    const build = ".cloudflare/output/v1";
    const cf = join(workspace, "apps/cli/node_modules/cf/bin/cf");
    for (const cwd of [prepared.engine, prepared.edge])
      await run(process.execPath, [cf, "deploy", "--prebuilt", "--dry-run"], {
        cwd,
        env: { ...env, CLOUDFLARE_ACCOUNT_ID: settings.account },
      });
    const engine = join(prepared.engine, build);
    const workers = new Miniflare({
      cf: false,
      workers: [
        {
          config: {
            name: "engine",
            ...workerCompatibility,
            manifest: await builtWorker(engine),
            assets: {
              directory: join(engine, "workers/default/assets"),
              hasUserWorker: true,
              runWorkerFirst: true,
            },
            env: {
              ASSETS: { type: "assets" },
              BUILDS: { type: "r2", name: "builds" },
              ACCOUNT: { type: "text", value: settings.account },
              TOKEN: { type: "text", value: "local" },
              INSTALLATION: { type: "json", value: { prefix } },
            },
          },
        },
        {
          config: {
            name: "edge",
            ...workerCompatibility,
            manifest: await builtWorker(join(prepared.edge, build)),
            env: { SITES_DOMAIN: { type: "text", value: settings.sitesDomain } },
          },
        },
        {
          config: {
            name: "caller",
            ...workerCompatibility,
            manifest: {
              mainModule: "index.js",
              modules: {
                "index.js": {
                  type: "esm",
                  contents:
                    "export default { async fetch(_, env) { return Response.json(await env.ENGINE.listRuntimes()); } }",
                },
              },
            },
            env: { ENGINE: { type: "worker", worker: "engine" } },
          },
        },
      ],
    });
    onTestFinished(() => workers.dispose());
    const caller = await workers.getWorker("caller");
    const versions = await caller.fetch("https://local/");
    expect(await versions.json()).toMatchObject([{ version: expect.stringMatching(/^\d+\./u) }]);
    const edge = await workers.getWorker("edge");
    const absent = await edge.fetch(`https://admin.${settings.sitesDomain}/`);
    expect(absent.status).toBe(404);
  },
);
