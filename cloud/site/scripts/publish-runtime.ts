import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { Installation, openCloud } from "@repo/cloud-projects";
import { readFiles, runtimeBuildOf } from "@repo/deploy";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

/** They have the names of the Cloud site's secrets. */
const settings = Config.all({
  installation: Config.schema(Schema.fromJsonString(Installation), "INSTALLATION"),
  account: Config.String("CLOUDFLARE_ACCOUNT"),
  token: Config.Redacted("CLOUDFLARE_TOKEN"),
  keyId: Config.String("BUILDS_KEY_ID"),
  keySecret: Config.Redacted("BUILDS_KEY_SECRET"),
});

/** The command deploys the same Runtime into an owner's account, so a site runs alike in both. */
const inCommand = (path: string) =>
  fileURLToPath(new URL(`../node_modules/@pakshi/cli/${path}`, import.meta.url));
const Manifest = Schema.fromJsonString(Schema.Struct({ version: Schema.String }));

/** Stores this version of Pakshi's Runtime for all projects, and prints what names it. */
const publish = Effect.gen(function* () {
  const { installation, account, token, keyId, keySecret } = yield* settings;
  const read = (path: string) => Effect.promise(() => readFile(inCommand(path)));
  const { version } = yield* Schema.decodeEffect(Manifest)(String(yield* read("package.json")));
  const runtime = runtimeBuildOf(
    version,
    yield* read("dist/runtime-worker.js"),
    yield* readFiles(inCommand("dist/studio-files")),
  );
  const cloud = openCloud({
    installation,
    account,
    token: Redacted.value(token),
    masterSecret: "not needed to publish",
    bucketKeys: { id: keyId, secret: Redacted.value(keySecret) },
  });
  yield* Effect.promise(() => cloud.publishRuntime(runtime));
  return runtime.version;
});

console.log(await Effect.runPromise(Effect.provide(publish, NodeServices.layer)));
