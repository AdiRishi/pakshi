import { createHash } from "node:crypto";

import { siteFormat } from "@repo/definition";
import type { BuildManifest } from "@repo/deploy/shared";
import { env, exports } from "cloudflare:workers";
import { expect, it } from "vitest";

const engine = exports.default;
const walks = { id: "walks-id", name: "walks" };
const code = new TextEncoder().encode("export default {}");
const hash = createHash("sha256").update(code).digest("hex");
const build: BuildManifest = {
  definition: {
    format: siteFormat,
    name: "Walks",
    timeZone: "Europe/London",
    languages: ["en"],
    collections: {},
    pages: {},
    secrets: [],
    handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
  },
  main: "index.js",
  compatibility: { date: "2026-12-01", flags: [] },
  modules: [
    { name: "index.js", type: "application/javascript+module", hash, size: code.byteLength },
  ],
  assets: [],
};
const bodyOf = (bytes: Uint8Array) => new Response(bytes).body!;

it("stores the Runtime that it brings along, once somebody asks which there are", async () => {
  expect((await env.BUILDS.list()).objects).toEqual([]);
  const [first, ...others] = await engine.listRuntimes();
  expect([first?.version, others]).toEqual(["1.0.0-own", []]);
  expect(await engine.findFormats("1.0.0-own")).toEqual({ oldest: 1, newest: 2 });
  expect(await engine.listRuntimes()).toEqual([first]);
});

it("takes the files of a build that was offered, and nothing else", async () => {
  const offer = await engine.offerBuild(walks, build, []);
  if (offer.status !== "done") throw new Error(offer.reason);
  expect(offer.missing).toEqual([{ hash, size: code.byteLength }]);
  const upload = (bytes: Uint8Array, of = hash) =>
    engine.uploadFile(walks, offer.build, { hash: of, body: bodyOf(bytes) });

  const other = new TextEncoder().encode("export default []");
  expect(await upload(other)).toMatchObject({ status: "later" });
  expect(await upload(new Uint8Array(5))).toMatchObject({ status: "later" });
  expect(await upload(code, "0".repeat(64))).toMatchObject({ status: "refused" });
  expect(await engine.offerBuild(walks, build, [])).toEqual(offer);
  expect(await upload(code)).toEqual({ status: "done" });
  expect(await engine.offerBuild(walks, build, [])).toEqual({ ...offer, missing: [] });
});

it("asks whoever wants a deployment what is wanted, although that is another Worker", async () => {
  let asked = 0;
  const wanted = async () => {
    asked += 1;
    return null;
  };
  // Another run works on the project, says the Cloud site.
  expect(await engine.converge(walks, { wanted })).toMatchObject({ status: "later" });
  expect(asked).toBeGreaterThan(0);
});

it("refuses a build that names a Worker to be bound to", async () => {
  const bound = { ...build, services: { OTHER: "somebody-elses-shop" } };
  expect(await engine.offerBuild(walks, bound, [])).toMatchObject({ status: "refused" });
  expect((await env.BUILDS.list()).objects).toEqual([]);
});
