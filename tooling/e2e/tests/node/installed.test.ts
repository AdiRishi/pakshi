import { execFile, spawn } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

import { afterAll, beforeAll, expect, it, onTestFinished } from "vitest";

const run = promisify(execFile);
const packages = {
  pakshi: "packages/pakshi",
  "@pakshi/module": "packages/module",
  "@pakshi/cli": "apps/cli",
};
/** Without this, Vite would take the site for one that is being tested. */
const env = { ...process.env, VITEST: "", NO_COLOR: "1" };
const workspace = resolve(import.meta.dirname, "../../../..");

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

let folder: string;
let site: string;
const inSite = (file: string, ...args: readonly string[]) =>
  run(process.execPath, [join(site, "node_modules", file), ...args], { cwd: site, env });

/** Makes a site as `npm create pakshi` does, with the packages as npm would get them. */
beforeAll(async () => {
  // Beside pnpm's store, so that it links the files of the packages instead of copying them.
  const cache = join(homedir(), ".cache");
  await mkdir(cache, { recursive: true });
  folder = await mkdtemp(join(cache, "pakshi-installed-"));
  site = join(folder, "my-club");
  const pack = (source: string) =>
    run("pnpm", ["pack", "--pack-destination", folder], { cwd: join(workspace, source) });
  await Promise.all([...Object.values(packages), "apps/create-pakshi"].map(pack));
  const archives = await readdir(folder);
  const archiveOf = (name: string) => {
    const start = `${name.replace("@", "").replace("/", "-")}-0`;
    return join(folder, archives.find((file) => file.startsWith(start)) ?? "");
  };
  await run("tar", ["-xf", archiveOf("create-pakshi")], { cwd: folder });
  await run(process.execPath, ["package/index.js", "my-club", "--no-install"], {
    cwd: folder,
    env: { ...env, npm_config_user_agent: "pnpm" },
  });
  const manifest = JSON.parse(await readFile(join(site, "package.json"), "utf8"));
  for (const name of Object.keys(packages)) manifest.devDependencies[name] = archiveOf(name);
  delete manifest.dependencies.pakshi;
  await writeFile(join(site, "package.json"), JSON.stringify(manifest));
  await run("pnpm", ["install", "--prefer-offline"], { cwd: site });
}, 120_000);
afterAll(() => rm(folder, { recursive: true }));

it("checks and builds a new site, and has the command", async () => {
  const { stdout } = await inSite("@pakshi/cli/index.js", "--help");
  expect(stdout).toContain("Build the site and put it online");
  await run("pnpm", ["run", "check"], { cwd: site, env });
  await run("pnpm", ["run", "build"], { cwd: site, env });
  const output = join(site, ".cloudflare/output/v1/definition.json");
  expect(JSON.parse(await readFile(output, "utf8"))).toMatchObject({ name: "My site" });
}, 60_000);

it("shows emails and missing secrets during development, and takes an import", async () => {
  await writeFile(join(site, "src/site.ts"), siteCode);
  await writeFile(join(site, "src/routes/weather.ts"), weatherRoute);
  await writeFile(join(site, ".dev.vars"), "WEATHER_KEY=sunny\n");
  await mkdir(join(site, "old"));
  const entry = { fields: { title: "Storm", body: "<p>Rain.</p>" }, oldAddresses: ["/7.html"] };
  await writeFile(join(site, "old/storm.json"), JSON.stringify(entry));

  let terminal = "";
  const vite = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "dev"], {
    cwd: site,
    env,
  });
  onTestFinished(() => void vite.kill());
  vite.stdout.on("data", (text) => (terminal += text));
  vite.stderr.on("data", (text) => (terminal += text));
  const see = (text: RegExp | string) =>
    expect.poll(() => terminal, { timeout: 20_000 }).toMatch(text);

  await see(/SMS_KEY=\.\.\./u);
  expect(terminal).not.toContain("WEATHER_KEY=");
  const address = /Local:\s+(http:\S+)\//u.exec(terminal)?.[1] ?? "";
  expect(await (await fetch(`${address}/weather`)).text()).toBe("sunny");

  await fetch(`${address}/pakshi/sign-in`, {
    method: "POST",
    headers: { Origin: address },
    body: new URLSearchParams({ email: "asha@example.com" }),
    redirect: "manual",
  });
  await see(/Email to asha@example\.com\n +Subject: \d{4} \d{4} is your code/u);

  await inSite("@pakshi/cli/index.js", "import", "news", "old", "--local", "--publish");
  const old = await fetch(`${address}/7.html`, { redirect: "manual" });
  expect(old.status).toBe(301);
  expect(old.headers.get("Location")).toBe(`${address}/news/storm`);
}, 60_000);
