import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { promisify } from "node:util";

import { createStaffClient } from "@repo/staff-client";
import { expect, it, onTestFinished } from "vitest";

import { copySite, siteEnv, startDev, workspace } from "./dev-server";

const run = promisify(execFile);

/** A new site with these files in `src`. */
async function makeSite(files: { readonly [path: string]: string }) {
  const site = await copySite("examples/starter", "tooling/e2e");
  const save = async (path: string, code: string) => {
    await mkdir(join(site, "src", path, ".."), { recursive: true });
    await writeFile(join(site, "src", path), code);
  };
  await Promise.all(Object.entries(files).map(([path, code]) => save(path, code)));
  return { site, save };
}

const build = (site: string) =>
  run(process.execPath, ["node_modules/vite/bin/vite.js", "build"], { cwd: site, env: siteEnv });

const action = (name: string) => `
import { site } from "../site";
import { word } from "../word";

site.action("home", "${name}", { label: word, needs: "home.edit", run: () => word });
`;
const wordRoute = `
import { createFileRoute } from "@tanstack/react-router";

import { word } from "../word";

export const Route = createFileRoute("/word")({
  server: { handlers: { GET: () => new Response(word) } },
});
`;

const streamRoute = `
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/stream")({
  server: { handlers: { GET: () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode("ready")); },
  })) } },
});
`;

it("builds a site after a formatter changes the generated registration", async () => {
  const { site, save } = await makeSite({});
  const original = await readFile(join(site, "src/pakshi.gen.ts"), "utf8");
  await save("pakshi.gen.ts", original.replaceAll('"', "'").replaceAll(";", ""));
  await build(site);
  expect(await readFile(join(site, "src/pakshi.gen.ts"), "utf8")).toBe(original);
});

it("keeps site links on Vite's host and fallback port and picks up edits", async () => {
  const busy = createServer().listen(0);
  onTestFinished(() => void busy.close());
  await once(busy, "listening");
  const bound = busy.address();
  if (!bound || typeof bound === "string") throw new Error("Expected a listening port.");
  const { port } = bound;
  const { site, save } = await makeSite({
    "site.ts": 'export { site } from "@/shop";',
    "shop.ts": siteCode("buyer"),
    "studio/desk.tsx": `export default {
      label: "Reception", needs: "home.read", component: () => <p>Reception</p>,
    };`,
    "word.ts": 'export const word = "one";',
    "handlers/greet.ts": action("greet"),
    "routes/word.ts": wordRoute,
    "routes/stream.ts": streamRoute,
  });
  // The Studio page only becomes known when Vite resolves the site's alias.
  await writeFile(
    join(site, "shop.config.ts"),
    `import config from "./vite.config.ts";
     export default { ...config, resolve: { alias: { "@": import.meta.dirname + "/src" } } };`,
  );
  const { address, studio } = await startDev(
    site,
    "--config",
    "shop.config.ts",
    "--host",
    "127.0.0.1",
    "--port",
    String(port),
  );
  expect(Number(new URL(address).port)).toBeGreaterThan(port);
  expect(new URL(address).hostname).toBe("127.0.0.1");
  const developerLink = new URL(studio);
  const siteHost = new URL(address).hostname;
  expect(developerLink.hostname).not.toBe(siteHost);
  expect((await fetch(studio)).status).toBe(200);
  developerLink.hostname = siteHost;
  expect((await fetch(developerLink, { redirect: "manual" })).status).toBe(404);
  const open = async (path: string) => {
    const response = await fetch(address + path);
    return { status: response.status, text: await response.text() };
  };
  expect((await open("/")).text).toContain("Welcome");
  expect((await open("/robots.txt")).text).toContain(`${address}/sitemap.xml`);
  expect(await open("/word")).toEqual({ status: 200, text: "one" });

  // A page can keep a request open for as long as somebody looks at it.
  const stream = new AbortController();
  onTestFinished(() => stream.abort());
  const response = await fetch(`${address}/stream`, { signal: stream.signal });
  expect(response.status).toBe(200);
  const first = await response.body?.getReader().read();
  expect(new TextDecoder().decode(first?.value)).toBe("ready");
  await save("word.ts", 'export const word = "two";');
  await expect.poll(() => open("/word")).toEqual({ status: 200, text: "two" });

  await save("handlers/again.ts", action("greet"));
  await expect
    .poll(async () => (await open("/word")).text)
    .toContain('There are two of the action \\"home.greet\\"');
  await save("handlers/again.ts", action("wave"));
  await expect.poll(() => open("/word")).toEqual({ status: 200, text: "two" });
});

it.each(["configured", "keyless"])(
  "checks %s tax calculators offline in local Studio",
  async (kind) => {
    const receiver = createServer((_, response) => response.end()).listen(0, "127.0.0.1");
    onTestFinished(() => void receiver.close());
    await once(receiver, "listening");
    const address = receiver.address();
    expect.assert(address && typeof address !== "string");
    const configured = kind === "configured";
    const { site } = await makeSite({
      "site.ts": `
import { defineTaxProvider } from "@pakshi/module";
import { defineSite } from "pakshi";

const calculate = async () => ({ refused: "No quote" });
const local = defineTaxProvider({
  id: "postcode", title: "Postcode", secrets: ${configured ? '{ POSTCODE_KEY: "Use a test key." }' : "{}"}, calculate,
  async check(keys) {
    if (Object.keys(keys).length !== ${configured ? 1 : 0}) return "refused";
    if (keys.POSTCODE_KEY !== ${configured ? '"sample"' : "undefined"}) return "refused";
    const response = await fetch("http://127.0.0.1:${address.port}/");
    return response.status === 403 ? "test" : "refused";
  },
});
const border = defineTaxProvider({
  id: "border", title: "Border", secrets: { BORDER_TOKEN: "Add a token." }, calculate,
});
export const site = defineSite({
  name: "Pottery", timeZone: "Europe/London", languages: ["en-GB"], data: {},
  email: { from: "hello@pottery.example" },
  payments: { currencies: { GBP: "stripe" } },
  shop: { deliverTo: ["GB"], taxProviders: [local, border] },
});
`,
    });
    if (configured)
      await writeFile(
        join(site, ".dev.vars"),
        "POSTCODE_KEY=sample\nPOSTCODE_OTHER=unused\nBORDER_TOKEN=\n",
      );
    const { studio } = await startDev(site);
    const session = await fetch(studio, { redirect: "manual" });
    const cookie = session.headers
      .getSetCookie()
      .map((part) => part.split(";")[0])
      .join("; ");
    const staff = createStaffClient({
      send: (path, init) =>
        fetch(new URL(path, studio), {
          ...init,
          headers: { origin: new URL(studio).origin, cookie },
        }),
    });
    expect((await staff.call("taxes.providers", {})).providers).toMatchObject([
      { id: "postcode", state: "test", missing: [] },
      { id: "border", state: "missing", missing: [{ name: "BORDER_TOKEN", help: "Add a token." }] },
    ]);
  },
);

it("shows what a new shop needs", async () => {
  const { site } = await makeSite({
    "site.ts": `
import { defineSite } from "pakshi";

export const site = defineSite({
  name: "Hill Lane Pottery",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  email: { from: "hello@hill-lane.example" },
  payments: { currencies: { GBP: "stripe" } },
  shop: { deliverTo: ["GB"] },
  data: {},
});
`,
  });
  const { printed } = await startDev(site);
  expect(printed()).toContain("Read local emails in this terminal");
  expect(printed()).toContain("Add a way to deliver or collect orders");
  expect(printed()).toContain("count its stock under Inventory");
});

it("identifies the process that holds the local database", async ({ signal }) => {
  const { site } = await makeSite({});
  const { pid } = await startDev(site);
  await expect(
    run(process.execPath, ["node_modules/vite/bin/vite.js", "dev"], {
      cwd: site,
      env: siteEnv,
      signal,
    }),
  ).rejects.toMatchObject({
    code: 1,
    stderr: expect.stringMatching(new RegExp(`\\bkill ${pid}\\b`, "u")),
  });
});

const siteCode = (field: string) => `
import { defineSite, field, records, single } from "pakshi";

export const site = defineSite({
  name: "A shop",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  data: {
    home: single({ path: "/", fields: { headline: field.text({ default: "Welcome" }) } }),
    visits: records({ fields: { ${field}: field.text() } }),
  },
});
`;
const handlers = (more = "") => `
import { site } from "../site";

export const remind = site.workflow("remind", { input: {}, run: async () => {} });
${more}
`;
const typeRoute = `
import { createFileRoute } from "@tanstack/react-router";

import { remind } from "../handlers/remind";

export const Route = createFileRoute("/type")({
  server: { handlers: { GET: () => new Response(typeof remind.start) } },
});
`;

it("works again after each mistake, also one that was there when it started", async () => {
  const { site, save } = await makeSite({
    "site.ts": siteCode("accountId"),
    "handlers/remind.ts": handlers(),
    "routes/type.ts": typeRoute,
  });
  const { address, see, printed } = await startDev(site);
  const open = async () => (await fetch(`${address}/type`)).text();
  await see("visits.accountId has a name that Pakshi uses itself");
  await save("site.ts", siteCode("buyer"));
  await expect.poll(open).toBe("function");

  for (const more of ["site.nothing();", "syntax error("]) {
    await save("handlers/remind.ts", handlers(more));
    await expect.poll(open).not.toBe("function");
    // Vite's watcher misses the second of two quick changes.
    await save("site.ts", siteCode("accountId"));
    await save("site.ts", siteCode("payer"));
    await save("handlers/remind.ts", handlers());
    await expect.poll(open).toBe("function");
  }
  expect(printed()).not.toContain("There are two of");
});

const visitsModule = (id: string, count = "id.length") => `
import { defineModule } from "@pakshi/module/runtime";
import * as Effect from "effect/Effect";

import { visits } from "./contract";

const id = ${id};
export default defineModule(visits, {
  migrations: [],
  handlers: { count: () => Effect.succeed(${count}) },
});
`;

it("keeps Studio open on the working modules until one that workerd refuses is fixed", async () => {
  const { site, save } = await makeSite({
    "visits/contract.ts": `
import { contract, operation } from "@pakshi/module/contract";
import * as Schema from "effect/Schema";

export const visits = contract("clinic-visits", {
  operations: {
    count: operation({ says: "How many came.", input: {}, output: Schema.Int, reads: true }),
  },
});
`,
    "visits/runtime.ts": visitsModule('"clinic"'),
    "site.ts": `
import { siteModule } from "@pakshi/module";
import { defineSite } from "pakshi";

import type { visits } from "./visits/contract";

export const site = defineSite({
  name: "Clinic",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  modules: { visits: siteModule<typeof visits>({ id: "clinic-visits", package: "#visits" }) },
  data: {},
});
`,
  });
  const manifest = JSON.parse(await readFile(join(site, "package.json"), "utf8"));
  const imports = { "#visits/runtime": "./src/visits/runtime.ts" };
  await writeFile(join(site, "package.json"), JSON.stringify({ ...manifest, imports }));
  const { studio, see, printed } = await startDev(site);
  const openStudio = async () => (await fetch(studio, { redirect: "manual" })).status;
  expect(await openStudio()).toBe(303);

  // Node runs this while it loads a file, and workerd only while it answers a request.
  await save("visits/runtime.ts", visitsModule("crypto.randomUUID()"));
  await see("The Runtime can't start with what src/site.ts adds");
  await expect.poll(openStudio).toBe(303);

  const restarts = () => printed().split("server restarted").length;
  const before = restarts();
  await save("visits/runtime.ts", visitsModule('"clinic"', "crypto.randomUUID().length"));
  await expect.poll(restarts).toBeGreaterThan(before);
  await expect.poll(openStudio).toBe(303);
});

const germanSite = `
import { defineSite } from "pakshi";

export const site = defineSite({
  name: "Bäckerei Lindner",
  timeZone: "Europe/Vienna",
  languages: ["de-AT"],
  email: { from: "hallo@lindner.example" },
  accounts: { join: "anyone" },
  data: {},
});
`;

it("speaks a language that only the site has, and stops a build for a name that Pakshi hasn't", async () => {
  const { site, save } = await makeSite({
    "site.ts": germanSite,
    "texts/de.json": '{ "accounts.signIn": "Anmelden" }',
  });
  const { address, see } = await startDev(site);
  const open = async () => (await fetch(`${address}/pakshi/sign-in`)).text();
  await expect.poll(open).toContain(">Anmelden</h1>");
  await see('Pakshi has no texts in "de"');
  await save("texts/de.json", '{ "accounts.signIn": "Hereinspaziert" }');
  await expect.poll(open).toContain(">Hereinspaziert</h1>");

  await save("texts/de.json", '{ "accounts.codeLead": "Der Code ist unterwegs." }');
  await see("leaves out {email}, {count}");
  await save("texts/de.json", '{ "fields.required": "Bitte ausfüllen." }');
  await build(site);
  await save("texts/de.json", '{ "accounts.signin": "Anmelden" }');
  await expect(build(site)).rejects.toMatchObject({
    stderr: expect.stringContaining('Did you mean "accounts.signIn"?'),
  });
});

const readHome = "export const readHome = () => site.data.home.get();";
const serverFunction = `
import { createServerFn } from "@tanstack/react-start";
import { type Money, refused } from "pakshi";

export type Price = Money;
export const openHome = createServerFn().handler(() => (refused(0) ? null : readHome()));
`;

it("stops when a file takes Pakshi to the browser, and names what to move", async () => {
  const reason = '"readHome" in src/pages.ts uses "./site", which only works on the server';
  const { site, save } = await makeSite({
    "pages.ts": `import { site } from "./site";\n${serverFunction}${readHome}`,
  });
  await expect(build(site)).rejects.toMatchObject({ stderr: expect.stringContaining(reason) });
  const { address, see } = await startDev(site);
  expect((await fetch(`${address}/src/pages.ts`)).status).toBe(500);
  await see(reason);

  await save("home.ts", `import { site } from "./site";\n${readHome}`);
  await save("pages.ts", `import { readHome } from "./home";\n${serverFunction}`);
  await expect.poll(async () => (await fetch(`${address}/src/pages.ts`)).status).toBe(200);
  await build(site);
});

it("stops for an extension whose file also has a server function", async () => {
  const { site } = await makeSite({
    "seats.ts": `
import { defineExtension } from "@pakshi/module";
import { createServerFn } from "@tanstack/react-start";

export const seats = defineExtension({ id: "seats", data: {}, setup: () => ({}) });
export const countSeats = createServerFn().handler(() => 12);
`,
    "routes/seats.tsx": `
import { createFileRoute } from "@tanstack/react-router";

import { countSeats } from "../seats";

export const Route = createFileRoute("/seats")({ loader: () => countSeats() });
`,
  });
  await expect(build(site)).rejects.toMatchObject({
    stderr: expect.stringContaining('"seats" in src/seats.ts uses "@pakshi/module"'),
  });
});

const letterRoute = (actions: string) => `
import { createFileRoute } from "@tanstack/react-router";

import { site } from "../site";

const actions = ${actions};
export const Route = createFileRoute("/letter")({
  server: { handlers: { POST: () => new Response(site.today()) } },
  component: () => <p>{actions.stop.label}</p>,
});
`;

it("uses the site's own server entry, and sends no JavaScript with <NoScripts />", async () => {
  const root = await readFile(join(workspace, "examples/starter/src/routes/__root.tsx"), "utf8");
  const { site, save } = await makeSite({
    "server.ts": `
import handler, { createServerEntry } from "@tanstack/react-start/server-entry";

export default createServerEntry({
  async fetch(request) {
    const response = await handler.fetch(request);
    response.headers.set("X-Server", "own");
    return response;
  },
});
`,
    "routes/__root.tsx": `import { NoScripts } from "pakshi/react";\n${root
      .replace(", Scripts }", " }")
      .replace("<Scripts />", "<NoScripts />")}`,
  });
  const { address, see } = await startDev(site);
  const page = await fetch(address);
  expect(page.headers.get("X-Server")).toBe("own");
  const html = await page.text();
  expect(html).toContain("<h1>Welcome</h1>");
  expect(html).not.toMatch(/<script|modulepreload/u);

  // The browser never asks for the code of such a page, and the build would be the first to look.
  const open = async () => {
    const answer = await fetch(`${address}/letter`, { headers: { Accept: "text/html" } });
    return `${answer.status} ${await answer.text()}`;
  };
  await save(
    "routes/letter.tsx",
    letterRoute("{ stop: { run: () => site.today(), label: 'Stop' } }"),
  );
  await expect.poll(open).toMatch(/^500 .*src\/routes\/letter\.tsx uses \\"\.\.\/site\\"/su);
  await see("src/routes/letter.tsx uses");
  await save("routes/letter.tsx", letterRoute("{ stop: { label: 'Stop' } }"));
  await expect.poll(open).toMatch(/^200 .*<p>Stop<\/p>/su);
});
