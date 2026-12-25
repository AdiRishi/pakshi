import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

import { expect, it, onTestFinished } from "vitest";

import { siteEnv, startDev } from "./dev-server";

const run = promisify(execFile);
const workspace = resolve(import.meta.dirname, "../../../..");

/** A new site with these files in `src`. */
async function makeSite(files: { readonly [path: string]: string }) {
  // Vite doesn't watch a folder inside of node_modules.
  const site = await mkdtemp(join(workspace, "tooling/e2e/.site-"));
  onTestFinished(() => rm(site, { recursive: true }));
  await cp(join(workspace, "examples/starter"), site, {
    recursive: true,
    filter: (path) => !/\/(?:node_modules|\.\w+)$/u.test(path),
  });
  // A folder of its own, because Vite keeps its cache there.
  const installed = join(workspace, "tooling/e2e/node_modules");
  await mkdir(join(site, "node_modules"));
  const packages = (await readdir(installed)).filter((name) => name !== ".vite");
  await Promise.all(
    packages.map((name) => symlink(join(installed, name), join(site, "node_modules", name))),
  );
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

site.action("home", "${name}", { label: word, run: () => word });
`;
const wordRoute = `
import { createFileRoute } from "@tanstack/react-router";

import { word } from "../word";

export const Route = createFileRoute("/word")({
  server: { handlers: { GET: () => new Response(word) } },
});
`;

it("serves a site while its files change, and the addresses that it prints", async () => {
  const busy = createServer().listen(0);
  onTestFinished(() => void busy.close());
  // SAFETY: It listens on a port, and only a socket file gives a string here.
  const { port } = busy.address() as AddressInfo;
  const { site, save } = await makeSite({
    "word.ts": 'export const word = "one";',
    "handlers/greet.ts": action("greet"),
    "routes/word.ts": wordRoute,
  });
  const { address, studio } = await startDev(site, "--port", String(port));
  expect(address).not.toContain(String(port));
  expect((await fetch(studio)).status).toBe(200);
  const open = async (path: string) => {
    const response = await fetch(address + path);
    return { status: response.status, text: await response.text() };
  };
  expect(await open("/word")).toEqual({ status: 200, text: "one" });

  await save("word.ts", 'export const word = "two";');
  await expect.poll(() => open("/word")).toEqual({ status: 200, text: "two" });

  await save("handlers/again.ts", action("greet"));
  await expect
    .poll(async () => (await open("/word")).text)
    .toContain('There are two of the action \\"home.greet\\"');
  await save("handlers/again.ts", action("wave"));
  await expect.poll(() => open("/word")).toEqual({ status: 200, text: "two" });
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
