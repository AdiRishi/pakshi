import { cp, mkdir, mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join, resolve } from "node:path";

import { expect, it, onTestFinished } from "vitest";

import { startDev } from "./dev-server";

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
