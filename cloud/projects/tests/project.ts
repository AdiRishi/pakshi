import { createHash } from "node:crypto";

import type { SiteDefinition } from "@repo/definition";
import { packBuild, runtimeBuildOf } from "@repo/deploy";
import { accountId, dyingConnection, runtimeCode } from "@repo/deploy/testing";
import * as Schema from "effect/Schema";

import { openCloud, type Wanted } from "../src/index.ts";
import { fakeCloud, type FakeCloud } from "./fake-cloud.ts";
import { installation } from "./installation.ts";

const definition: SiteDefinition = {
  format: 1,
  name: "Walks",
  timeZone: "Asia/Kolkata",
  languages: ["en"],
  collections: {},
  pages: {},
  secrets: [],
  handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
};

/** A build whose home page says `page`, with one script that has the page's name in its own. */
export function buildOf(
  page: string,
  change: Partial<SiteDefinition> = {},
  flags = ["nodejs_compat"],
) {
  const script = Buffer.from(`the script of ${page}`);
  return packBuild({
    definition: { ...definition, ...change },
    fingerprint: page,
    main: "index.js",
    modules: [
      {
        name: "index.js",
        content_type: "application/javascript+module",
        content_base64: Buffer.from(page).toString("base64"),
      },
    ],
    compatibility: { date: "2026-12-01", flags },
    assets: [{ path: `/assets/${page}.js`, hash: "", size: script.byteLength, bytes: script }],
  });
}
type Build = ReturnType<typeof buildOf>;

const Page = Schema.Struct({
  page: Schema.String,
  release: Schema.Int,
  secrets: Schema.Record(Schema.String, Schema.String),
  trusted: Schema.Boolean,
});

export const runtimeOf = (note: string) => {
  const code = runtimeCode(note);
  return { ...runtimeBuildOf("1.0.0", code), code };
};

/** The project "walks", and what the Cloud site does with it. */
export async function openWalks(account: FakeCloud = fakeCloud(), id = "walks-id") {
  const project = { id, name: "walks" };
  const cloudWith = (fetch: typeof globalThis.fetch) =>
    openCloud({
      installation,
      account: accountId,
      token: account.token,
      masterSecret: "master",
      uploadKeys: { id: "key", secret: "secret" },
      fetch,
    });
  const cloud = cloudWith(account.fetch);
  for (const note of ["first", "second"]) {
    const { code, ...runtime } = runtimeOf(note);
    await cloud.publishRuntime(runtime, code);
  }
  let wanted: Wanted | null = null;
  const converge = () => cloud.converge(project, { wanted: async () => wanted });

  /** Uploads what is missing, and says what was. */
  async function upload({ manifest, files }: Build) {
    const offer = await cloud.offerBuild(project, JSON.parse(JSON.stringify(manifest)));
    if ("refused" in offer) throw new Error(offer.refused);
    for (const { hash } of offer.missing)
      account.objects.set(`${id}/files/${hash}`, new Uint8Array(files.get(hash) ?? []));
    return { build: offer.build, missing: offer.missing };
  }
  async function wantBuild(build: Build, runtime = "first") {
    const uploaded = await upload(build);
    wanted = { state: "online", build: uploaded.build, runtime: runtimeOf(runtime).version };
    return wanted;
  }

  return {
    account,
    project,
    cloud,
    converge,
    upload,
    wantBuild,
    want: (next: Wanted | null) => {
      wanted = next;
    },
    deploy: async (build: Build, runtime?: string) => {
      await wantBuild(build, runtime);
      return converge();
    },
    /** Runs `converge` until its process dies at one request. `false` if it was done before. */
    async dieAt(at: number, applied: boolean) {
      const { fetch, died } = dyingConnection(account.fetch, at, applied);
      return Promise.race([
        died.then(() => true),
        cloudWith(fetch)
          .converge(project, { wanted: async () => wanted })
          .then(() => false),
      ]);
    },
    /** The home page, or `null` if there is none. */
    async page() {
      const response = account.visit("walks");
      return response.ok ? Schema.decodeUnknownSync(Page)(await response.json()) : null;
    },
    /** The release that Studio and jobs follow. */
    activated: () => [...account.databases.values()][0]?.live,
  };
}

export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
