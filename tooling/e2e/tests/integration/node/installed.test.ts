import { execFile, spawnSync } from "node:child_process";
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

import { chromium, devices, expect } from "@playwright/test";
import { staffCallPath, workerCompatibility } from "@repo/definition/hosting";
import type { Output, StaffCall } from "@repo/staff-client";
import * as Schema from "effect/Schema";
import { Miniflare } from "miniflare";
import { aroundAll, assert, it } from "vitest";
import zod from "zod/package.json" with { type: "json" };

import { createOrganization } from "../../../scripts/organization";
import { openBuiltSite } from "./built-site";
import { type OnCleanup, siteEnv as env, startDevWithCleanup, workspace } from "./dev-server";
import { openExample } from "./example";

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
let example: (
  name: string,
  files?: Readonly<Record<string, string>>,
) => ReturnType<typeof openExample>;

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
  const [create, pakshi, cli, module, booking] = await Promise.all([
    pack("apps/create-pakshi"),
    pack("packages/pakshi"),
    pack("apps/cli"),
    pack("packages/pakshi-module"),
    pack("examples/booking"),
  ]);
  const packed = { pakshi, "@pakshi/cli": cli, "@example/booking": booking };
  example = (name, files) => openExample(folder.path, name, packed, files);
  await run("tar", ["-xf", create], { cwd: folder.path });
  starter = join(folder.path, "My Club");
  await run(process.execPath, ["package/index.js", starter, "--no-install"], {
    cwd: folder.path,
    env: { ...env, npm_config_user_agent: "pnpm" },
  });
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

it("keeps the chosen console after project selection and handover", async ({ onTestFinished }) => {
  const root = await mkdtempDisposable(join(dirname(starter), "handover-"));
  onTestFinished(() => root.remove());
  const origin = "https://first.example";
  const other = "https://second.example";
  const target = { origin, cloud: "walks" };
  const create = async (name: string, consoleOrigin: string) => {
    const folder = join(root.path, name);
    await run(process.execPath, [
      join(dirname(starter), "package/index.js"),
      folder,
      "--no-install",
      "--origin",
      consoleOrigin,
    ]);
    await symlink(join(starter, "node_modules"), join(folder, "node_modules"));
    return folder;
  };
  const first = await create("first", origin);
  const second = await create("second", other);
  const consoles = join(root.path, "consoles.mjs");
  await writeFile(
    consoles,
    `
    globalThis.fetch = async (input, init) => {
      const request = new Request(input, init);
      const { origin, pathname } = new URL(request.url);
      if (pathname === "/api/login") {
        const { project } = await request.json();
        const grant = project ? { project, access: "preview" } : null;
        return Response.json({ email: "owner@example.com", token: origin, grant });
      }
      if (pathname === "/api/projects" && request.headers.get("authorization") === "Bearer " + origin)
        return Response.json([{ name: "walks" }]);
      process.exit(2);
    };
  `,
  );
  const cli =
    (cwd: string, home: string, settings: NodeJS.ProcessEnv = {}) =>
    async (...args: string[]) => {
      const { stdout } = await run(
        process.execPath,
        ["--import", consoles, join(cwd, "node_modules/@pakshi/cli/index.js"), ...args, "--json"],
        {
          cwd,
          env: {
            ...env,
            XDG_CONFIG_HOME: join(root.path, home),
            PAKSHI_CLOUD: undefined,
            PAKSHI_DEPLOY_KEY: undefined,
            ...settings,
          },
        },
      );
      return Schema.decodeSync(Schema.fromJsonString(Schema.JsonObject))(stdout);
    };
  const owner = cli(first, "owner");
  expect(await owner("info")).toMatchObject({ destination: { origin, cloud: null } });
  expect(await owner("login")).toMatchObject({
    url: expect.stringContaining(origin + "/connect?"),
  });
  await owner("login", "WXYZ-BCDF");
  await expect(owner("link", "unavailable")).rejects.toMatchObject({ code: 1 });
  expect(await owner("link", "walks")).toEqual(target);
  await expect(owner("link", "elsewhere")).rejects.toMatchObject({ code: 1 });
  expect(JSON.parse(await readFile(join(first, "pakshi.json"), "utf8"))).toEqual(target);

  const copy = join(root.path, "copy");
  await cp(first, copy, { recursive: true, verbatimSymlinks: true });
  const agent = cli(copy, "agent");
  await expect(agent("login", "--project", other + "/sites/walks")).rejects.toMatchObject({
    code: 1,
  });
  await agent("login", "--project", origin + "/sites/walks");
  expect(await agent("login", "WXYZ-BCDF")).toMatchObject({
    origin,
    grant: { project: "walks", access: "preview" },
  });
  const next = cli(copy, "next");
  expect(await next("info")).toMatchObject({ destination: target });
  expect(await next("login")).toMatchObject({ url: expect.stringContaining(origin + "/connect?") });
  await next("login", "WXYZ-BCDF");

  const neighbor = cli(second, "neighbor");
  await neighbor("login");
  await neighbor("login", "WXYZ-BCDF");
  expect(await neighbor("link", "walks")).toEqual({ origin: other, cloud: "walks" });
  const ci = cli(copy, "ci", { PAKSHI_CLOUD: other, PAKSHI_DEPLOY_KEY: "key" });
  for (const wrong of [ci, cli(copy, "neighbor")])
    await expect(wrong("deploy")).rejects.toMatchObject({
      code: 1,
      stdout: expect.stringContaining(origin),
    });
});

it("discovers the installed site from the current configuration without building or signing in", async ({
  onTestFinished,
}) => {
  const site = await newSite(onTestFinished);
  await writeFile(
    join(site, "pakshi.json"),
    JSON.stringify({ origin: "https://console.example", cloud: "my-club" }),
  );
  await writeFile(
    join(site, "src/features.ts"),
    `
    import { siteModule } from "@pakshi/module";
    export const features = {
      accounts: { join: "anyone" },
      modules: {
        kits: siteModule({ id: "kiln-pickups", package: "@kiln/pickups", options: { key: "${canary}" } }),
      },
    };
  `,
  );
  await writeFile(
    join(site, "src/site.ts"),
    `
    import { defineSite } from "pakshi";
    import { features } from "./features";
    console.log("${canary}");
    export const site = defineSite({
      name: "My club", timeZone: "Europe/London", languages: ["en-GB"], data: {},
      email: { from: "hello@club.example" }, secrets: ["WEATHER_KEY"], ...features,
    });
  `,
  );
  const before = await readdir(site);
  const { stdout, stderr } = await command(site, "info", "--json");
  expect(stderr).toBe("");
  expect(stdout).not.toContain(canary);
  expect(stdout).not.toContain("WEATHER_KEY");
  expect(JSON.parse(stdout)).toMatchObject({
    framework: "TanStack Start",
    hosting: "cloud",
    destination: { origin: "https://console.example", cloud: "my-club" },
    release: "organization",
    modules: ["accounts", "email", "kiln-pickups"],
    guides: expect.arrayContaining([
      "node_modules/pakshi/docs/accounts.md",
      "node_modules/pakshi/docs/organizations.md",
      "node_modules/pakshi/docs/install-module.md",
    ]),
    issues: [],
  });
  expect(await readdir(site)).toEqual(before);
});

it("checks, builds and serves the homepage of a freshly installed site", async ({
  onTestFinished,
}) => {
  const site = await newSite(onTestFinished);
  const { stdout } = await command(site, "--help");
  expect(stdout).toContain("deploy");
  await run("pnpm", ["run", "check"], { cwd: site, env });
  await run("pnpm", ["run", "build"], { cwd: site, env });
  const output = join(site, ".cloudflare/output/v1");
  const { address, definition } = await openBuiltSite({
    output,
    onCleanup: onTestFinished,
    assets: join(output, "workers/default/assets"),
    worker: await readFile(join(site, "node_modules/@pakshi/cli/local-worker.js"), "utf8"),
  });
  expect(definition).toMatchObject({ name: "My site" });
  const browser = await chromium.launch();
  onTestFinished(() => browser.close());
  const phone = devices["Pixel 5"];
  const page = await browser.newPage({ ...phone, javaScriptEnabled: false });
  const response = await page.goto(address);
  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { name: "Welcome" })).toBeVisible();
  expect(await page.evaluate(() => window.innerWidth)).toBe(phone.viewport.width);
}, 60_000);

it("shows local emails and missing secrets without printing the configured secret", async ({
  onTestFinished,
}) => {
  const site = await newSite(onTestFinished);
  await writeFile(join(site, "src/site.ts"), siteCode);
  await writeFile(join(site, "src/routes/weather.ts"), weatherRoute);
  await writeFile(join(site, ".dev.vars"), "WEATHER_KEY=sunny\n");
  await mkdir(join(site, "src/handlers"));
  await writeFile(join(site, "src/handlers/reminders.ts"), reminders);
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

  expect(printed()).not.toContain("sunny");
}, 60_000);

it("redirects a local import's old address to its published page", async ({ onTestFinished }) => {
  const site = await newSite(onTestFinished);
  await writeFile(join(site, "src/site.ts"), siteCode);
  await mkdir(join(site, "old"));
  const entry = { fields: { title: "Storm", body: "<p>Rain.</p>" }, oldAddresses: ["/7.html"] };
  await writeFile(join(site, "old/storm.json"), JSON.stringify(entry));

  const { address } = await startDevWithCleanup(onTestFinished, site);
  await command(site, "import", "news", "old", "--local", "--publish");
  const old = await fetch(`${address}/7.html`, { redirect: "manual" });
  expect(old.status).toBe(301);
  expect(old.headers.get("Location")).toBe(`${address}/news/storm`);
}, 60_000);

it("type-checks a shop's packing list with strict declaration checks", async ({
  onTestFinished,
}) => {
  const cwd = await newSite(onTestFinished);
  await writeFile(
    join(cwd, "packing.ts"),
    `
import { defineSite } from "pakshi";

const site = defineSite({
  name: "My shop", languages: ["en"], timeZone: "Europe/London", data: {},
  email: { from: "orders@shop.example" },
  payments: { currencies: { GBP: "stripe" } },
  shop: { deliverTo: ["GB"] },
});
const order = await site.system.shop.orders.packing({ id: "123" });
export const outstanding: number[] = order.lines.map(line => line.toSend);
// @ts-expect-error The quantity to send is a number.
order.lines.map(line => line.toSend.trim());
`,
  );
  const flags = ["--ignoreConfig", "--strict", "--noEmit", "--module", "preserve"];
  const result = spawnSync("pnpm", ["exec", "tsc", ...flags, "packing.ts"], {
    cwd,
    env,
    encoding: "utf8",
  });
  expect(result.status, result.stdout + result.stderr).toBe(0);
});

async function hostedWorker(path: string) {
  const contents = await readFile(path, "utf8");
  expect(contents.includes(canary), path).toBe(false);
  return {
    mainModule: "index.js",
    modules: { "index.js": { type: "esm" as const, contents } },
  };
}

async function checkRegistration({
  address,
  runtime,
  name,
  prefix,
  publicRegistration,
  onTestFinished,
}: Pick<Awaited<ReturnType<typeof openBuiltSite>>, "address" | "runtime"> & {
  name: string;
  prefix: string;
  publicRegistration: boolean;
  onTestFinished: OnCleanup;
}) {
  const browser = await chromium.launch();
  onTestFinished(() => browser.close());
  const askForCode = async (email: string) => {
    const tab = await browser.newPage();
    await tab.goto(`${address}/sites`);
    await tab.getByLabel("Email address").fill(email);
    const before = (await runtime.emails()).length;
    await tab.getByRole("button", { name: "Email me a code" }).click();
    await tab.getByLabel("Code", { exact: true }).waitFor();
    await runtime.settle();
    const mail = (await runtime.emails(before)).find(({ to }) => to === email);
    assert(mail);
    return { tab, code: mail.subject.match(/^\d{4} \d{4}/u)?.[0] };
  };
  const signIn = async (email: string) => {
    const { tab, code } = await askForCode(email);
    assert(code);
    await tab.getByLabel("Code", { exact: true }).fill(code);
    await tab.getByRole("button", { name: "Sign in" }).click();
    await expect(tab).toHaveURL(`${address}/sites`);
    return tab;
  };
  const outsider = "mei@elsewhere.example";
  if (publicRegistration) {
    const owner = await signIn(outsider);
    await owner.getByRole("link", { name: "Open Organizations" }).click();
    await expect(owner.getByText("Create an organization for your first site")).toBeVisible();
    await expect(owner.getByRole("link", { name: "Installation" })).toHaveCount(0);
    const guest = "kai@another.example";
    for (const organization of ["Music", "Sport"]) {
      await owner.goto(`${address}/organizations`);
      await createOrganization(owner, organization);
      await owner.getByRole("button", { name: "Invite somebody" }).click();
      const dialog = owner.getByRole("dialog");
      await dialog.getByLabel("Email address").fill(guest);
      await dialog.getByRole("button", { name: "Invite" }).click();
      await expect(owner.getByRole("list", { name: "Organization invitations" })).toContainText(
        guest,
      );
    }
    await owner.goto(`${address}/installation`);
    await expect(owner.getByRole("heading", { name: "This page isn't here" })).toBeVisible();

    const invited = await signIn(guest);
    await expect(invited.getByRole("link", { name: "Open Organizations" })).toBeVisible();
    await invited.getByRole("button", { name: "Accept: Music" }).click();
    await expect(invited.getByRole("button", { name: "Accept: Music" })).toHaveCount(0);
    const again = await signIn(guest);
    await expect(again.getByRole("button", { name: "Accept: Sport" })).toBeVisible();
    await again.goto(`${address}/organizations`);
    const memberships = again.getByRole("list", { name: "Organizations" });
    await expect(memberships.getByRole("listitem")).toHaveCount(1);
    await expect(memberships).toContainText("Music");
    await expect(again.getByRole("button", { name: "New organization" })).toBeVisible();

    const admin = await signIn(`ada@${prefix}.example`);
    await admin.goto(`${address}/installation`);
    await expect(admin.getByText("Anyone can sign in and create organizations")).toBeVisible();
    await admin.goto(`${address}/people`);
    await expect(admin.getByText(/Anyone can sign in and create an organization/u)).toBeVisible();
    await admin.getByRole("link", { name: guest }).click();
    await admin.getByRole("button", { name: "More actions" }).click();
    await admin.getByRole("menuitem", { name: `Remove from ${name}` }).click();
    await admin.getByRole("button", { name: `Remove from ${name}` }).click();
    await expect(admin.getByText(`By ada@${prefix}.example`)).toBeVisible();
    await again.reload();
    await expect(again.getByLabel("Email address")).toBeVisible();
    expect((await askForCode(guest)).code).toBeUndefined();

    await admin.goto(`${address}/people`);
    await admin.getByRole("button", { name: "Invite somebody" }).click();
    const restore = admin.getByRole("dialog");
    await restore.getByLabel("Email address").fill(guest);
    await restore.getByRole("radio", { name: "No access yet" }).check();
    await restore.getByRole("button", { name: "Invite" }).click();
    await expect(restore).toBeHidden();
    const restored = await signIn(guest);
    await restored.getByRole("link", { name: "Open Organizations" }).click();
    await expect(restored.getByText("Create an organization for your first site")).toBeVisible();
    await createOrganization(restored, "Garden");
  } else {
    expect((await askForCode(outsider)).code).toBeUndefined();
    const colleague = await signIn("kai@acme.co.uk");
    await expect(
      colleague.getByText("Ask an owner or an administrator to invite you."),
    ).toBeVisible();
    await colleague.goto(`${address}/organizations`);
    await expect(colleague.getByText("You aren't in an organization yet")).toBeVisible();
    await expect(colleague.getByRole("button", { name: "New organization" })).toHaveCount(0);
  }
}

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
    domains: "anyone",
    email: "mail@post.arts.example",
    look: { accent: "#125678", background: "#ffffff", text: "#111111" },
  },
])(
  "starts the hosted Workers for $prefix from the installed command",
  { timeout: 60_000 },
  async ({ prefix, ...installationSettings }, { onTestFinished }) => {
    const site = await newSite(onTestFinished);
    const cli = join(site, "node_modules/@pakshi/cli");
    const { name, domains, email, look } = installationSettings;
    const resources = {
      prefix,
      account: "0123456789abcdef0123456789abcdef",
      directory: "0123456789abcdef0123456789abcdef",
      sitesDomain: `${prefix}-sites.example`,
      domainsZone: null,
    };
    const { prepareHosted } = await import(`${cli}/hosted.js`);
    const {
      site: output,
      input,
    }: {
      site: string;
      input: {
        engine: string;
        edge: string;
        assets: string;
        installationSettings: typeof installationSettings;
      };
    } = await prepareHosted(
      join(site, prefix),
      { ...installationSettings, administrator: canary },
      { ...resources, token: canary },
    );
    expect(input.installationSettings).toEqual(installationSettings);
    const entries = await readdir(join(site, prefix), {
      recursive: true,
      withFileTypes: true,
    });
    for (const file of entries.filter((entry) => entry.isFile())) {
      const path = join(file.parentPath, file.name);
      expect((await readFile(path)).includes(canary)).toBe(false);
    }
    const { definition, address, runtime } = await openBuiltSite({
      output,
      onCleanup: onTestFinished,
      assets: join(output, "workers/default/assets"),
      worker: await readFile(join(cli, "local-worker.js"), "utf8"),
      secrets: {
        ADMINISTRATOR: `ada@${prefix}.example`,
        SITES_DOMAIN: resources.sitesDomain,
      },
    });
    expect(definition).toEqual(JSON.parse(await readFile(join(output, "definition.json"), "utf8")));
    expect(definition).toMatchObject({
      name: `Pakshi at ${name}`,
      accounts: { join: domains === "anyone" ? "anyone" : { domains }, signInWith: ["email"] },
      email: { from: `Pakshi at ${name} <${email}>` },
      pages: { look },
    });
    const page = await fetch(`${address}/sign-in`, { headers: { Origin: address } });
    expect(await page.text()).toContain(
      `Sign in to ${name.replaceAll("'", "&#x27;").replaceAll('"', "&quot;")}`,
    );
    await runtime.settle();
    expect(await runtime.emails()).toContainEqual(
      expect.objectContaining({
        from: { name: `Pakshi at ${name}`, address: email },
        html: expect.stringContaining(look.background),
      }),
    );

    await checkRegistration({
      address,
      runtime,
      name,
      prefix,
      publicRegistration: domains === "anyone",
      onTestFinished,
    });

    const workers = new Miniflare({
      cf: false,
      workers: [
        {
          config: {
            name: "engine",
            ...workerCompatibility,
            manifest: await hostedWorker(input.engine),
            assets: {
              directory: input.assets,
              hasUserWorker: true,
              runWorkerFirst: true,
            },
            env: {
              ASSETS: { type: "assets" },
              BUILDS: { type: "r2", name: "builds" },
              ACCOUNT: { type: "text", value: resources.account },
              TOKEN: { type: "text", value: "local" },
              INSTALLATION: { type: "json", value: { prefix } },
            },
          },
        },
        {
          config: {
            name: "edge",
            ...workerCompatibility,
            manifest: await hostedWorker(input.edge),
            env: { SITES_DOMAIN: { type: "text", value: resources.sitesDomain } },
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
    const absent = await edge.fetch(`https://admin.${resources.sitesDomain}/`);
    expect(absent.status).toBe(404);
  },
);

it("returns a bunk to the public chart when a volunteer cancels", async () => {
  const { browser, page, signIn } = await example("field-station");
  await signIn("/pakshi/sign-in", "isla@example.com");
  await page.goto("/", { waitUntil: "networkidle" });
  const opening = page.getByRole("button", { name: /^Night of .+\. 2 bunks free$/u }).first();
  const label = await opening.getAttribute("aria-label");
  assert(label);
  await opening.click();
  await page.getByRole("button", { name: "Reserve bunks" }).click();
  await expect(page.getByText("Your last reservation is on the chart.")).toBeVisible();
  const visitor = await browser.newPage();
  await visitor.goto(page.url());
  const night = visitor.getByRole("button", { name: label.slice(0, label.indexOf(".")) });
  await expect(night).toHaveAccessibleName(/\. 1 bunk free$/u);
  await page.reload({ waitUntil: "networkidle" });
  const stay = page.getByRole("listitem").filter({ hasText: "1 bunk for 1 night" });
  await stay.getByText("Cancel this stay").click();
  await stay.getByRole("button", { name: "Give up 1 bunk" }).click();
  await expect(stay).toHaveCount(0);
  await visitor.reload();
  await expect(night).toHaveAccessibleName(label);
}, 120_000);

it("shares the festival selection and the cancelled screening without scripts", async () => {
  const { browser, page } = await example("film-festival");
  await page.goto("/");
  const filters = page.getByRole("navigation", { name: "Filter screenings" });
  await filters.getByRole("link", { name: /^Saturday/u }).click();
  await filters.getByRole("link", { name: "Old Mill" }).click();
  await filters.getByRole("link", { name: "Open captions only" }).click();
  const friend = await browser.newPage({ javaScriptEnabled: false });
  await friend.goto(page.url());
  await expect(friend.getByText("3 screenings", { exact: true })).toBeVisible();
  await friend.getByRole("link", { name: "The Wind Holds" }).click();
  await expect(friend.getByText("The screening copy failed its final check.")).toBeVisible();
}, 120_000);

it("keeps the flaw visible until the buyer puts the jug back", async () => {
  const { page } = await example("pottery");
  await page.goto("/", { waitUntil: "networkidle" });
  await page.getByRole("link", { name: "Celadon jug" }).click();
  const flaw = page.getByText(/It leans to the left/u);
  await expect(flaw).toBeVisible();
  await page.getByRole("button", { name: "Add to basket, £32.00" }).click();
  await expect(page.getByRole("heading", { name: "Your basket" })).toBeVisible();
  await expect(flaw).toBeVisible();
  await page.getByRole("button", { name: "Put the celadon jug back" }).click();
  await expect(page.getByRole("heading", { name: "Your basket is empty" })).toBeVisible();
}, 120_000);

it("keeps the other guest's dinner when a family changes an RSVP", async () => {
  const { page, invitation } = await example("wedding");
  await page.goto(invitation("/invitation/"), { waitUntil: "networkidle" });
  await expect(page.getByText("Trout", { exact: true })).toBeVisible();
  const navigation = await page.evaluate(
    () =>
      performance
        .getEntriesByType("navigation")
        .find((entry) => entry instanceof PerformanceNavigationTiming)?.type,
  );
  expect(navigation).toBe("navigate");
  await page.getByRole("button", { name: "Change our answers" }).click();
  await page.getByRole("radio", { name: /^Vegan/u }).check();
  await page.getByRole("button", { name: "Send our answers" }).click();
  await expect(page.getByText("Thank you! We have your answers.")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Vegan", { exact: true })).toBeVisible();
  await expect(page.getByText("Children's dinner", { exact: true })).toBeVisible();
}, 120_000);

it("publishes the newspaper alert in both editions", async () => {
  const { page, studio } = await example("newspaper");
  await page.goto("/en");
  const alert = page.getByRole("link", { name: /^Port Louis gives priority/u });
  await expect(alert).toHaveCount(0);
  await page.goto(studio);
  await page
    .getByRole("navigation", { name: "Menu" })
    .getByRole("link", { name: "Ligne rouge" })
    .click();
  await page.getByText("Show English too").click();
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("checkbox", { name: /^English/u }).check();
  await dialog.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByText("It's online")).toBeVisible();
  await page.goto("/en");
  await alert.click();
  await expect(
    page.getByRole("heading", { name: "The port reopens with nineteen ships waiting" }),
  ).toBeVisible();
  await page.goto("/fr");
  await expect(page.getByRole("link", { name: /^Port-Louis donne la priorité/u })).toBeVisible();
}, 120_000);

it("shows the last tins as gone after a volunteer packs and delivers a parcel", async () => {
  const { page, signIn } = await example("food-bank");
  await signIn("/sign-in", "ravi@example.com");
  await page.goto("/work", { waitUntil: "networkidle" });
  await page.getByRole("link", { name: /Sam Pascoe/u }).click();
  await page.getByRole("button", { name: /^Packed:/u }).click();
  await expect(page.getByText(/1 packed for the vans/u)).toBeVisible();
  await page.getByRole("link", { name: /Van 1/u }).click();
  await page.getByRole("button", { name: "Delivered" }).click();
  await expect(page.getByText("0 of 1 still to deliver")).toBeVisible();
  await page.goto("/");
  await expect(page.locator("body")).toContainText("Tinned tuna, 145 g, none left");
}, 120_000);

// Sales close an hour before class. Buy a sibling's place in today's class even on an evening run.
const sibling = `
import { today } from "@example/booking";
import { createFileRoute } from "@tanstack/react-router";
import { site } from "../site";

export const Route = createFileRoute("/sibling")({
  server: { handlers: {
    async POST() {
      const places = await site.data.bookings.all({ where: { starts: today(site) } });
      const tara = places.find(({ who }) => who === "Tara");
      if (!tara) throw new Error("Tara needs a place in today's class.");
      const { classId, starts, timeZone } = tara;
      const { url } = await site.payments.start({
        title: "Small voices for Leela",
        price: { classes: classId },
        currency: "GBP",
        creates: { bookings: { classId, starts, timeZone, who: "Leela" } },
        returnTo: "/you",
      });
      return new Response(url);
    },
  } },
});
`;

it("shares attendance with families and observers but sends payment details only to the tutor", async () => {
  const { page, signIn, invitation, browser } = await example("singing-school", {
    "src/routes/sibling.ts": sibling,
  });
  async function acceptInvitation(role: "tutor" | "observer", name: string) {
    const staff = await browser.newPage();
    await staff.goto(invitation("/studio/invitation", role));
    await staff.getByLabel("Your name").fill(name);
    await staff.getByLabel("Choose a password").fill("lesson with Tara");
    const [report] = await Promise.all([
      staff.waitForResponse((response) => {
        if (new URL(response.url()).pathname !== staffCallPath) return false;
        const { call, input } = response.request().postDataJSON();
        return call === "reports.run" && input.name === "today";
      }),
      staff.getByRole("button", { name: "Get started" }).click(),
    ]);
    const { ok }: { ok: Output<StaffCall, "reports.run"> } = await report.json();
    const register = staff.frameLocator("iframe");
    await register.locator("label").filter({ hasText: "Small voices" }).click();
    const students = register.getByRole("listitem");
    const leela = students.filter({ hasText: "Leela" });
    const tara = students.filter({ hasText: "Tara" });
    const place = ok.rows.find((row) => row.student === "Leela");
    assert.isDefined(place, role + " should see Leela in today's register");
    return { staff, tara, leela, place, rows: ok.rows };
  }

  await signIn("/come-in", "meena@example.com");
  const sale = await page.request.post("/sibling");
  await expect(sale).toBeOK();
  await page.goto(await sale.text());
  await page.frameLocator("iframe").getByRole("button", { name: /^Pay /u }).click();
  await page.getByRole("button", { name: "Pay", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/you");
  const mark = page.getByText("Leela was marked present");
  await expect(mark).toHaveCount(0);
  const tutor = await acceptInvitation("tutor", "Asha");
  expect(tutor.place).toMatchObject({
    booking: expect.any(String),
    payment: "Paid",
    paidMinorUnits: 800,
    currency: "GBP",
    present: false,
  });
  await expect(tutor.tara).toContainText("No payment linked");
  await expect(tutor.leela).toContainText("£8.00 paid");
  await tutor.leela.getByRole("button", { name: /Mark present: Leela/u }).click();
  await tutor.staff.getByRole("button", { name: "Save attendance" }).click();
  await expect(tutor.leela.getByRole("button", { name: /Undo: Leela/u })).toBeVisible();
  await page.reload();
  await expect(mark).toBeVisible();

  const observer = await acceptInvitation("observer", "Raj");
  expect(observer.place).toMatchObject({ booking: tutor.place.booking, present: true });
  const disclosed = observer.rows.filter(
    ({ payment, paidMinorUnits, currency }) =>
      payment != null || paidMinorUnits != null || currency != null,
  );
  expect(disclosed).toEqual([]);
  await expect(observer.leela.getByText("Present", { exact: true })).toBeVisible();
  await expect(observer.leela).not.toContainText("£8.00 paid");
  await expect(observer.tara).not.toContainText("No payment linked");
  await expect(observer.leela.getByRole("button")).toHaveCount(0);
}, 120_000);
