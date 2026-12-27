import { createHash } from "node:crypto";

import { siteFormat } from "@repo/definition";
import type { BuildManifest } from "@repo/deploy/shared";
import { env, exports } from "cloudflare:workers";
import { expect, it } from "vitest";

const engine = exports.default;
const walks = { id: "0b5f0c4e-7c1d-4f0e-9d0b-2f6f2a7c9e11", name: "walks" };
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
/** How the engine says that something has another form than the Cloud site ever gives it. */
const otherForm = "SchemaError";
const bodyOf = (bytes: Uint8Array) => new Response(bytes).body!;

it("stores the Runtime that it brings along, once somebody asks which there are", async () => {
  expect((await env.BUILDS.list()).objects).toEqual([]);
  const [first, ...others] = await engine.listRuntimes();
  expect([first?.version, others]).toEqual(["1.0.0-own", []]);
  expect(await engine.findFormats("1.0.0-own")).toEqual({ oldest: 1, newest: 2 });
  expect(await engine.listRuntimes()).toEqual([first]);
});

it("makes the bundled Runtime available before a first preview", async () => {
  const version = await engine.previewRuntime();
  expect(version).toBe("1.0.0-own");
  expect(await engine.findFormats(version)).toEqual({ oldest: 1, newest: 2 });
});

it("denies outbound preview requests even for a path matching an engine asset", async () => {
  const response = await engine.fetch("https://provider.example/files.json");
  expect(response.status).toBe(404);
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

/** `expect` looks at more than the answer, and each look at a call to another Worker is a call too. */
const answerOf = async (call: PromiseLike<unknown>) => call;

it("lets nobody name anything else in the account", async () => {
  const gone = { state: "deleted", goesAt: 1, known: 0 } as const;
  const wanted = async () => gone;
  const elsewhere = [
    { ...walks, id: "x/../customer-photos" },
    { ...walks, id: "builds" },
    { ...walks, name: "evil.example/" },
    { ...walks, name: "x/../../../customer/scripts/shop" },
  ];
  for (const project of elsewhere) {
    await expect(answerOf(engine.converge(project, { wanted }))).rejects.toThrow(otherForm);
    await expect(
      answerOf(engine.removePeople(project, { accounts: [], emails: [] })),
    ).rejects.toThrow(otherForm);
    await expect(answerOf(engine.reconcile([{ ...project, wanted: gone }]))).rejects.toThrow(
      otherForm,
    );
  }
  const secret = { name: "../../shop", value: "x", reader: "site" } as const;
  await expect(answerOf(engine.setSecret(walks, secret))).rejects.toThrow(otherForm);
  await expect(answerOf(engine.removeDomain(walks, "evil.example/"))).rejects.toThrow(otherForm);
  await expect(answerOf(engine.findFormats("../projects"))).rejects.toThrow(otherForm);
  const lies = async () => ({
    state: "online" as const,
    build: "../../x",
    runtime: "1.0.0-own",
    domain: null,
    visitors: null,
    known: 0,
  });
  await expect(answerOf(engine.converge(walks, { wanted: lies }))).rejects.toThrow(otherForm);
  // @ts-expect-error Uploads are made of it, and it isn't for the Cloud site.
  await expect(answerOf(engine.findUpload(walks, "", ""))).rejects.toThrow("findUpload");
});

it("reads failures and request logs for the website", async () => {
  for (const limit of [1, 2_000])
    expect(await engine.findFailures(walks, limit)).toMatchObject({ status: "done", failures: [] });
  expect(await engine.findRequest(walks, "77aa")).toEqual({ status: "done", lines: [] });
  for (const limit of [0, 1.5, 2_001])
    await expect(answerOf(engine.findFailures(walks, limit))).rejects.toThrow(otherForm);
});

it("publishes only valid daily email limits to the edge", async () => {
  const limits = { forAll: 500, sites: [{ name: "walks", emailsADay: 10 }] };
  expect(await engine.setLimits(limits)).toEqual({ status: "done" });
  await expect(answerOf(engine.setLimits({ ...limits, forAll: 0 }))).rejects.toThrow(otherForm);
  await expect(
    answerOf(
      engine.setLimits({
        ...limits,
        sites: [{ name: "walks", emailsADay: 1_000_001 }],
      }),
    ),
  ).rejects.toThrow(otherForm);
  expect(await env.DIRECTORY.get("limits", "json")).toEqual(limits);
});
