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

it("lists the bundled Runtime once across repeated lookups", async () => {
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

it("keeps the Runtime assets private even on a direct request", async () => {
  const response = await engine.fetch("https://provider.example/files.json");
  expect(response.status).toBe(404);
});

it("refuses customer domains on an installation without a domain zone", async () => {
  const domain = { hostname: "www.walks.example", proof: "of-walks" };
  expect(await engine.setDomain(walks, domain)).toMatchObject({
    status: "refused",
    reason: expect.stringContaining("takes no domains"),
  });
});

it("keeps a missing build file retryable until its size and contents match", async () => {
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

it("leaves workflows online when a run loses the project and lets its successor take it offline", async () => {
  await env.DIRECTORY.put("online:walks", "1");
  const offline = { state: "offline", known: 0, goesAt: null } as const;
  let requested: typeof offline | null = offline;
  const wanted = async () => {
    const current = requested;
    requested = null;
    return current;
  };
  expect(await engine.converge(walks, { wanted })).toMatchObject({ status: "later" });
  expect(await env.DIRECTORY.get("online:walks")).toBe("1");

  expect(await engine.converge(walks, { wanted: async () => offline })).toMatchObject({
    status: "done",
    state: "offline",
  });
  expect(await env.DIRECTORY.get("online:walks")).toBeNull();
});

it("refuses a build that names a Worker to be bound to", async () => {
  const bound = { ...build, services: { OTHER: "somebody-elses-shop" } };
  expect(await engine.offerBuild(walks, bound, [])).toMatchObject({ status: "refused" });
  expect(await engine.listBuilds(walks)).toEqual({ status: "done", builds: [] });
});

/** `expect` looks at more than the answer, and each look at a call to another Worker is a call too. */
const answerOf = async (call: PromiseLike<unknown>) => call;

it.each([
  { ...walks, id: "x/../customer-photos" },
  { ...walks, id: "builds" },
  { ...walks, name: "evil.example/" },
  { ...walks, name: "x/../../../customer/scripts/shop" },
])("rejects the project $name with ID $id before changing resources", async (project) => {
  const gone = { state: "deleted", goesAt: 1, known: 0 } as const;
  await expect(answerOf(engine.converge(project, { wanted: async () => gone }))).rejects.toThrow(
    Error,
  );
  await expect(
    answerOf(engine.removePeople(project, { accounts: [], emails: [] })),
  ).rejects.toThrow(Error);
  await expect(answerOf(engine.reconcile([{ ...project, wanted: gone }]))).rejects.toThrow(Error);
});

it("rejects a path in a secret name", async () => {
  const secret = { name: "../../shop", value: "x", reader: "site" } as const;
  await expect(answerOf(engine.setSecret(walks, secret))).rejects.toThrow(Error);
});

it("rejects a path in a domain removal", async () => {
  await expect(answerOf(engine.removeDomain(walks, "evil.example/"))).rejects.toThrow(Error);
});

it("rejects a path in a Runtime version", async () => {
  // Missing Runtime metadata would also reject the call, even without validation.
  await env.BUILDS.put(
    "runtimes/../projects.json",
    JSON.stringify({
      accepts: { oldest: 1, newest: 2 },
      compatibility: build.compatibility,
      studio: [],
    }),
  );
  await expect(answerOf(engine.findFormats("../projects"))).rejects.toThrow(Error);
});

it("rejects a build path returned by the deployment callback", async () => {
  const wanted = async () => ({
    state: "online" as const,
    build: "../../x",
    runtime: "1.0.0-own",
    domain: null,
    visitors: null,
    known: 0,
  });
  await expect(answerOf(engine.converge(walks, { wanted }))).rejects.toThrow(Error);
});

it("allows an offered file to be uploaded without exposing its storage key", async () => {
  const offer = await engine.offerBuild(walks, build, []);
  if (offer.status !== "done") throw new Error(offer.reason);
  // @ts-expect-error The Cloud site may upload files but cannot ask for their storage keys.
  await expect(answerOf(engine.findUpload(walks, offer.build, hash))).rejects.toThrow(Error);
  expect(await engine.uploadFile(walks, offer.build, { hash, body: bodyOf(code) })).toEqual({
    status: "done",
  });
});

it("returns the failing request and its log through Worker RPC", async () => {
  const failure = { by: "site", request: "77aa", what: "A handler failed", kind: "TypeError" };
  for (const limit of [1, 2_000])
    expect(await engine.findFailures(walks, limit)).toMatchObject({
      status: "done",
      total: 1,
      failures: [failure],
    });
  expect(await engine.findRequest(walks, "77aa")).toMatchObject({
    status: "done",
    lines: [failure],
  });
  expect(await engine.findRequest(walks, "77bb")).toEqual({ status: "done", lines: [] });
});

it("rejects failure limits outside 1 to 2,000 whole records", async () => {
  for (const limit of [0, 1.5, 2_001])
    await expect(answerOf(engine.findFailures(walks, limit))).rejects.toThrow(otherForm);
});

it("imports only valid daily email limits", async () => {
  const limits = { forAll: 500, sites: [{ projectId: walks.id, name: "walks", emailsADay: 10 }] };
  await engine.initializeMail(limits);
  await expect(answerOf(engine.initializeMail({ ...limits, forAll: 0 }))).rejects.toThrow(
    otherForm,
  );
  await expect(
    answerOf(
      engine.initializeMail({
        ...limits,
        sites: [{ projectId: walks.id, name: "walks", emailsADay: 1_000_001 }],
      }),
    ),
  ).rejects.toThrow(otherForm);
});
