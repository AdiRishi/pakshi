import {
  backupClass,
  fromPakshi,
  observability,
  type Place,
  places,
  workerCompatibility,
  workerObservability,
} from "@repo/definition/hosting";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { namesOf } from "../site/finding/names.ts";
import { accountBinding, siteObjectClass } from "../site/versions/bindings.ts";
import { type RuntimeBuild, runtimeModules, runtimeScript } from "./runtime-build.ts";

interface Settings {
  readonly account: string;
  /** The Worker of the site. */
  readonly name: string;
  readonly place: Place | null;
  /** Where visitors open the site, and staff open Studio. */
  readonly address: string;
  readonly studioAddress: string;
  readonly hasSearch: boolean;
  readonly visitsWorker: string | null;
}

const visitsSite = (name: string) => `external-${name}`;
const output = ".cloudflare/output/v1";
const worker = `${output}/workers/default`;

/** Cloudflare gives a Worker this address by itself. Any other has to be set up. */
const ownDomain = (address: string) => {
  const { hostname } = new URL(address);
  return hostname.endsWith(".workers.dev") ? null : hostname;
};

/** The Runtime Worker as Cloudflare's Build Output describes it, for `cf deploy --prebuilt`. */
function buildOutput(
  { account, name, place, address, studioAddress, hasSearch, visitsWorker }: Settings,
  version: string,
) {
  const names = namesOf(name);
  const domain = ownDomain(studioAddress);
  const text = (value: string) => ({ type: "text", value });
  const config = {
    name: names.runtime,
    ...workerCompatibility,
    assets: { runWorkerFirst: true },
    ...(domain !== null && { domains: [domain], workersDev: false }),
    observability: workerObservability,
    env: {
      OBJECT: { type: "durable-object", worker: names.runtime, exportName: siteObjectClass },
      FILES: { type: "r2", name: names.bucket },
      BACKUPS: {
        type: "workflow",
        name: names.backups,
        worker: names.runtime,
        exportName: backupClass,
      },
      IMAGES: { type: "images" },
      AI: { type: "ai" },
      BROWSER: { type: "browser" },
      EMAIL: { type: "send-email" },
      ASSETS: { type: "assets" },
      SITE: { type: "worker", worker: names.site, props: fromPakshi },
      ...(visitsWorker && {
        VISITS: { type: "worker", worker: visitsWorker, props: { site: visitsSite(name) } },
        VISITS_SITE: text(visitsSite(name)),
      }),
      VERSION: { type: "version-metadata" },
      FOLLOWS_SITE: text("true"),
      SITE_ADDRESS: text(address),
      STUDIO_ADDRESS: text(studioAddress),
      [accountBinding]: text(account),
      ...(place !== null && { LOCATION_HINT: text(places[place].hint) }),
      ...(hasSearch && { AI_SEARCH: { type: "ai-search", name: names.searchIndex } }),
    },
    exports: {
      [siteObjectClass]: { type: "durable-object", storage: "sqlite" },
      [backupClass]: { type: "workflow", name: names.backups },
    },
    manifest: { type: "partial", mainModule: "worker.js", modules: {} },
  };
  return {
    settings: {
      producer: { name: "pakshi", version },
      settings: { accountId: account },
      buildContext: { isPreview: false },
    },
    config,
  };
}

/** The same for Wrangler, with the same files. */
function wranglerConfig({
  account,
  name,
  place,
  address,
  studioAddress,
  hasSearch,
  visitsWorker,
}: Settings) {
  const names = namesOf(name);
  const domain = ownDomain(studioAddress);
  return {
    name: names.runtime,
    account_id: account,
    main: `../${worker}/bundle/worker.js`,
    no_bundle: true,
    find_additional_modules: true,
    base_dir: `../${worker}/bundle`,
    rules: [{ type: "ESModule", globs: ["**/*.js"] }],
    compatibility_date: workerCompatibility.compatibilityDate,
    compatibility_flags: workerCompatibility.compatibilityFlags,
    ...(domain !== null && {
      routes: [{ pattern: domain, custom_domain: true }],
      workers_dev: false,
    }),
    assets: { directory: `../${worker}/assets`, binding: "ASSETS", run_worker_first: true },
    observability,
    durable_objects: { bindings: [{ name: "OBJECT", class_name: siteObjectClass }] },
    exports: { [siteObjectClass]: { type: "durable-object", storage: "sqlite" } },
    workflows: [{ binding: "BACKUPS", name: names.backups, class_name: backupClass }],
    r2_buckets: [{ binding: "FILES", bucket_name: names.bucket }],
    images: { binding: "IMAGES" },
    ai: { binding: "AI" },
    browser: { binding: "BROWSER" },
    send_email: [{ name: "EMAIL" }],
    services: [
      { binding: "SITE", service: names.site, props: fromPakshi },
      ...(visitsWorker
        ? [{ binding: "VISITS", service: visitsWorker, props: { site: visitsSite(name) } }]
        : []),
    ],
    version_metadata: { binding: "VERSION" },
    ...(hasSearch && { ai_search: [{ binding: "AI_SEARCH", instance_name: names.searchIndex }] }),
    vars: {
      ...(visitsWorker && { VISITS_SITE: visitsSite(name) }),
      FOLLOWS_SITE: "true",
      SITE_ADDRESS: address,
      STUDIO_ADDRESS: studioAddress,
      [accountBinding]: account,
      ...(place !== null && { LOCATION_HINT: places[place].hint }),
    },
  };
}

const jsonOf = <Value>(value: Value) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`);

/**
 * Writes a finished Runtime Worker into a folder, which the owner uploads with a tool of their own.
 * Nothing in it has to be built, and nobody edits it.
 */
export const writeFinishedRuntime = Effect.fn("writeFinishedRuntime")(function* (
  folder: string,
  runtime: RuntimeBuild,
  settings: Settings,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fs.remove(folder, { recursive: true, force: true });
  const write = Effect.fnUntraced(function* (name: string, bytes: Uint8Array) {
    const file = path.join(folder, name);
    yield* fs.makeDirectory(path.dirname(file), { recursive: true });
    yield* fs.writeFile(file, bytes);
  });
  const { settings: account, config } = buildOutput(settings, runtime.version);
  yield* write(`${output}/config.json`, jsonOf(account));
  yield* write(`${worker}/worker.config.json`, jsonOf(config));
  yield* write("wrangler/wrangler.jsonc", jsonOf(wranglerConfig(settings)));
  const { version, code, added } = runtime;
  const script = runtimeScript([], version, runtimeModules(version, code, added));
  for (const { name, content_base64: content } of script.modules)
    yield* write(`${worker}/bundle/${name}`, Buffer.from(content, "base64"));
  yield* Effect.forEach(
    runtime.studio,
    ({ path: name, bytes }) => write(`${worker}/assets${name}`, bytes),
    { concurrency: 16, discard: true },
  );
});
