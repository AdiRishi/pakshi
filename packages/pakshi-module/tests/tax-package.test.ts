import { execFile } from "node:child_process";
import { copyFile, mkdir, symlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

import { installPacked } from "@repo/packaging/packed-copy";
import { expect, it } from "vitest";

const run = promisify(execFile);
const here = resolve(import.meta.dirname, "..");

it("loads a separately packed tax calculator into a shop", async () => {
  await using sdk = await installPacked(here, [
    "pakshi",
    "effect",
    "@types/node",
    "@types/react",
    "react",
    "@tanstack/react-router",
    "@cloudflare/workers-types",
  ]);
  const source = join(sdk.project, "postcode");
  await mkdir(source);
  await copyFile(join(import.meta.dirname, "support/postcode.ts"), join(source, "index.ts"));
  await writeFile(
    join(source, "package.json"),
    JSON.stringify({
      name: "postcode-tax",
      version: "1.0.0",
      type: "module",
      exports: "./index.js",
      files: ["index.js", "index.d.ts"],
      peerDependencies: { "@pakshi/module": "*" },
    }),
  );
  const compile = async (cwd: string) =>
    run(
      join(here, "node_modules/.bin/tsc"),
      ["--strict", "--module", "nodenext", "--target", "esnext", "--declaration", "index.ts"],
      { cwd },
    ).catch(({ stdout }: { stdout: string }) => {
      throw new Error(stdout);
    });
  await compile(source);
  await using shop = await installPacked(source, []);
  for (const name of ["@pakshi", "pakshi", "effect", "@types", "react", "@tanstack", "@cloudflare"])
    await symlink(
      join(sdk.project, "node_modules", name),
      join(shop.project, "node_modules", name),
    );
  await writeFile(join(shop.project, "package.json"), JSON.stringify({ type: "module" }));
  await writeFile(
    join(shop.project, "index.ts"),
    `
    import { defineSite } from "pakshi";
    import { createSiteWorker } from "pakshi/worker";
    import { postcode } from "postcode-tax";
    const site = defineSite({
      name: "Wool", languages: ["en-GB"], timeZone: "Europe/London", data: {},
      email: { from: "hello@wool.example" }, payments: { currencies: { GBP: "stripe" } },
      shop: { deliverTo: ["GB"], taxProviders: [postcode] },
    });
    const worker = createSiteWorker({ site, handler: { fetch: () => new Response() } });
    const env = { PAKSHI: { fetch: async () => new Response() } };
    const results = [];
    for (const postcode of ["SW1A 1AA", "W1A 1AA"]) {
      const to = { line1: "1 Road", line2: "", city: "London", region: "", postcode, country: "GB" };
      const request = {
        seller: { place: to, taxNumber: "" }, on: "2027-03-10",
        ratesOf: { country: "GB", region: "" }, to, currency: "GBP",
        lines: [{ id: "goods", isGoods: true, quantity: 1, taxClass: null, code: null, amount: 12000, value: 12000 }],
      };
      const body = JSON.stringify({
        handler: "provider:tax.postcode", input: { request, secrets: { POSTCODE_KEY: "sample" } },
        run: null, pressedBy: null,
      });
      const sent = new Request("https://wool.example/pakshi/handle", { method: "POST", body });
      results.push(await (await worker.fetch(sent, env, { from: "pakshi" })).json());
    }
    console.log(JSON.stringify(results));
  `,
  );
  await compile(shop.project);
  const { stdout } = await run(process.execPath, ["index.js"], { cwd: shop.project });
  expect(JSON.parse(stdout)).toMatchObject([
    { ok: { reference: "SW1A 1AA", total: 2000 } },
    { ok: { reference: "W1A 1AA", total: 1000 } },
  ]);
}, 30_000);
