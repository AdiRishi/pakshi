import { execFile, spawn } from "node:child_process";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { connectToRuntime } from "@repo/local/runtime-client";
import { createStaffClient } from "@repo/staff-client";
import { expect, it, onTestFinished } from "vitest";

import { copySite, siteEnv, startDev, workerName } from "./dev-server";

/** As Cloudflare's template for React is set up, whose Worker only sees what isn't a page. */
const files = {
  "package.json": JSON.stringify({
    name: "orchard",
    type: "module",
    dependencies: { pakshi: "0.0.0" },
  }),
  "index.html": "<h1>The app in the browser</h1>",
  "vite.config.ts": `
import { cloudflare } from "@cloudflare/vite-plugin";
import { pakshi } from "pakshi/vite";
import { defineConfig } from "vite";

export default defineConfig({ plugins: [cloudflare({ inspectorPort: false }), pakshi()] });
`,
  "src/worker.ts": `
import { Hono } from "hono";

import { greet } from "./handlers/greet";
import { withPakshi } from "./pakshi.gen";

const app = new Hono();
app.post("/api/echo", (c) => c.text("echo"));
app.post("/admin/delete", (c) => c.text("deleted"));
app.get("/api/greeting", greet);

export default withPakshi({ fetch: app.fetch });
`,
  // Two files of the app's own in a folder whose name Pakshi uses too, and one of Pakshi's.
  "src/handlers/greet.ts": `
import type { Context } from "hono";

export const greet = (c: Context) => c.text("Hello from Hono");
`,
  "src/handlers/seed.ts": 'throw new Error("Usage: seed.ts <file>");',
  "src/handlers/picked.ts": `
import { site } from "../site";

site.action("home", "pick", { label: "Pick", needs: "home.edit", run: () => "Picked" });
`,
  "src/texts/en.json": '{ "nav.home": "Home" }',
  "src/site.ts": `
import { defineSite, field, single } from "pakshi";

export const site = defineSite({
  name: "Orchard",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  data: { home: single({ path: "/", fields: { heading: field.text() } }) },
});
`,
};

const workerConfig = (name: string, assets = "") => `
import { bindings, defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "${name}",
    entrypoint: "./src/worker.ts",
    compatibilityDate: "2026-12-01",
    compatibilityFlags: ["nodejs_compat"],
    env: { PAKSHI: bindings.worker({ worker: "${name}-runtime", props: { door: "site" } }) },
    ${assets}
  },
});
`;

async function makeApp(copyOf?: string) {
  const app = await copySite("tooling/e2e/app/src/routes", "tooling/e2e");
  const name = workerName(copyOf ?? app, "orchard");
  await writeFile(join(app, "pakshi.json"), JSON.stringify({ name, ownTool: true }));
  await writeFile(
    join(app, "cloudflare.config.ts"),
    workerConfig(name, 'assets: { notFoundHandling: "single-page-application" },'),
  );
  for (const [path, code] of Object.entries(files)) {
    await mkdir(join(app, path, ".."), { recursive: true });
    await writeFile(join(app, path), code);
  }
  return app;
}

async function checkedApp() {
  const app = await makeApp();
  const name = workerName(app, "orchard");
  await writeFile(join(app, "cloudflare.config.ts"), workerConfig(name));
  await writeFile(join(app, ".gitignore"), ".pakshi/");
  const command = (...args: string[]) =>
    promisify(execFile)(process.execPath, ["node_modules/@pakshi/cli/dist/index.js", ...args], {
      cwd: app,
      env: siteEnv,
    });
  await command("generate");
  const registration = () => readFile(join(app, "src/pakshi.gen.ts"), "utf8");
  const wrapper = await registration();
  return { app, command, registration, wrapper };
}

it("checks an existing Vite app without rebuilding it or claiming the Worker ran", async () => {
  const { app, command, registration, wrapper } = await checkedApp();
  await writeFile(
    join(app, "src/site.ts"),
    `${files["src/site.ts"]}\nconsole.log("Radio settings");`,
  );
  await writeFile(
    join(app, "src/worker.ts"),
    `
import { withPakshi as connect } from "@/pakshi.gen";
const monitor = (worker) => ({ ...worker });
const worker = monitor(connect({ fetch: () => new Response("radio") })) as ExportedHandler;
export default worker;
`,
  );
  await writeFile(
    join(app, "vite.config.ts"),
    `
import { cloudflare } from "@cloudflare/vite-plugin";
import { pakshi } from "pakshi/vite";
export default { plugins: [pakshi(), cloudflare()], resolve: { alias: { "@": import.meta.dirname + "/src" } } };`,
  );
  const { stdout, stderr } = await command("check", "--json");
  expect(stderr).toContain("Radio settings");
  expect(JSON.parse(stdout)).toMatchObject({ problems: [], mode: "vite", smokeTested: false });

  await writeFile(
    join(app, "src/worker.ts"),
    `
import { withPakshi as connect } from "@/pakshi.gen";
const worker = { fetch: () => new Response("radio") };
const wrapped = connect(worker);
export default worker;
`,
  );
  await expect(command("check", "--json")).rejects.toMatchObject({
    code: 1,
    stdout: expect.stringContaining("Export the wrapped Worker as the default export"),
  });

  expect(await registration()).toBe(wrapper);
});

it("names a missing site definition in the check report", async () => {
  const { app, command, registration, wrapper } = await checkedApp();
  await rm(join(app, "src/site.ts"));
  await expect(command("check", "--json")).rejects.toMatchObject({
    code: 1,
    stdout: expect.stringContaining('"file":"src/site.ts"'),
  });
  expect(await registration()).toBe(wrapper);
});

it("reports a Cloudflare plugin missing in development", async () => {
  const { app, command, registration, wrapper } = await checkedApp();
  await writeFile(
    join(app, "vite.config.ts"),
    `import { pakshi } from "pakshi/vite";
import { cloudflare } from "@cloudflare/vite-plugin";
export default ({ command }) => ({ plugins: [pakshi(), command === "build" && cloudflare()] });`,
  );
  await expect(command("check")).rejects.toMatchObject({
    code: 1,
    stdout: expect.stringContaining("@cloudflare/vite-plugin"),
  });
  expect(await registration()).toBe(wrapper);
});

/** What `vite dev` or this code prints until it ends by itself. */
async function startInVain(app: string, env: NodeJS.ProcessEnv, code?: string) {
  const program = code === undefined ? ["node_modules/vite/bin/vite.js", "dev"] : ["-e", code];
  const vite = spawn(process.execPath, program, { cwd: app, env });
  onTestFinished(() => void vite.kill());
  let printed = "";
  for (const output of [vite.stdout, vite.stderr]) output.on("data", (text) => (printed += text));
  const { promise, resolve, reject } = Promise.withResolvers<number | null>();
  vite.once("error", reject);
  vite.once("close", resolve);
  const exit = await promise;
  return { printed, code: exit };
}

it("connects Studio before the first registry poll and warns when the Hono app hides Pakshi pages", async () => {
  const app = await makeApp();
  await writeFile(
    join(app, "vite.config.ts"),
    `${files["vite.config.ts"]}
process.env.CHOKIDAR_USEPOLLING = "true";
process.env.CHOKIDAR_INTERVAL = "60000";`,
  );
  const { address, studio, printed } = await startDev(app);
  const ask = async (path: string, method = "POST") =>
    (await fetch(address + path, { method, body: method === "POST" ? "a=1" : null })).text();
  expect(await ask("/api/echo?pakshi-action=/admin/delete")).toBe("echo");
  expect(await ask("/api/greeting", "GET")).toBe("Hello from Hono");
  const runtime = connectToRuntime({
    address: new URL(studio).origin,
    send: fetch,
    leave: async () => null,
  });
  const staff = createStaffClient({ send: runtime.askAsStaff });
  expect(await staff.call("studio.open", {})).toMatchObject({ name: "Orchard" });
  const home = { collection: "home", id: "home" };
  const { revision } = await staff.call("content.save_draft", {
    ...home,
    language: "en-GB",
    values: { heading: "Orchard" },
    seo: null,
    revision: null,
  });
  await staff.call("content.publish", { ...home, languages: ["en-GB"], revision });
  expect(
    await staff.call("content.run_action", {
      ...home,
      language: "en-GB",
      action: "pick",
      input: {},
    }),
  ).toEqual({ message: "Picked" });
  expect(printed()).toContain("In cloudflare.config.ts, this is runWorkerFirst.");
}, 90_000);

it("refuses a second worktree that shares a running app's database", async () => {
  const app = await makeApp();
  await startDev(app);
  const { printed, code } = await startInVain(await makeApp(app), siteEnv);
  expect(code).toBe(1);
  expect(printed).toContain("Another copy of this app runs");
}, 90_000);

it("refuses to develop an app with staging settings", async () => {
  const { printed, code } = await startInVain(await makeApp(), { ...siteEnv, NODE_ENV: "staging" });
  expect(code).toBe(1);
  expect(printed).toContain('NODE_ENV is "staging" here');
}, 90_000);

it("keeps Hono running and names the required binding when a renamed site still points to the old Runtime", async () => {
  const app = await makeApp();
  const name = workerName(app, "renamed");
  await writeFile(join(app, "pakshi.json"), JSON.stringify({ name, ownTool: true }));
  const { address, printed } = await startDev(app);
  expect(await (await fetch(address + "/api/greeting")).text()).toBe("Hello from Hono");
  expect(printed()).toContain("PAKSHI");
  expect(printed()).toContain(`${name}-runtime`);
});

it("starts nothing for a server that never listens, as a framework opens one while it builds", async () => {
  const code = `
import("vite").then(async ({ createServer }) => {
  const server = await createServer();
  await server.close();
  console.log("closed");
});
`;
  const production = { ...siteEnv, NODE_ENV: "production" };
  const app = await makeApp();
  const { printed, code: exit } = await startInVain(app, production, code);
  expect(exit).toBe(0);
  expect(printed).toContain("closed");
  for (const file of ["data", "runtime.json"])
    await expect(stat(join(app, ".pakshi", file))).rejects.toMatchObject({ code: "ENOENT" });
}, 30_000);
