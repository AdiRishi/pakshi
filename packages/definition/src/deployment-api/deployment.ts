import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as Schema from "effect/Schema";

import { SiteDefinitionSchema } from "../schema.ts";
import type { LeftBehind } from "../site/left-behind.ts";
import { strictly } from "../strictly.ts";
import { AlsoFor, OnlyDeployer } from "./access.ts";
import { deployPath, staffCallPath, staffUploadPath } from "./paths.ts";

/** A webhook that Pakshi made at a payment provider and couldn't delete there. */
export const LeftWebhook = Schema.Struct({
  provider: Schema.String,
  account: Schema.String,
  url: Schema.String,
});

/** What a release would leave behind. Pakshi Cloud passes it on. */
export const LeftBehindSchema: Schema.Codec<LeftBehind> = Schema.Struct({
  values: Schema.Array(
    Schema.Struct({ place: Schema.String, entries: Schema.Int, isInside: Schema.Boolean }),
  ),
  keptUntil: Schema.Int,
});

const Link = Schema.Struct({ url: Schema.String, expiresAt: Schema.Int });

const deployment = HttpApiGroup.make("deployment")
  .add(
    HttpApiEndpoint.get("status", "/status", {
      success: Schema.Struct({
        version: Schema.String,
        /** The formats of a definition that this version can work with. */
        accepts: Schema.Struct({ oldest: Schema.Int, newest: Schema.Int }),
        /** `null` before the first release is live. */
        live: Schema.NullOr(Schema.Int),
      }),
    }),
    /** Which saved values of the live release a definition doesn't use. It changes nothing. */
    HttpApiEndpoint.post("leftBehind", "/left-behind", {
      payload: SiteDefinitionSchema,
      success: LeftBehindSchema,
    }),
    /** Makes the database fit a definition and stores it. The live release goes on as before. */
    HttpApiEndpoint.post("prepare", "/prepare", {
      payload: SiteDefinitionSchema,
      success: Schema.Struct({ release: Schema.Int }),
    }),
    HttpApiEndpoint.post("activate", "/activate", {
      payload: Schema.Struct({ release: Schema.Int }),
      success: Schema.Struct({ live: Schema.Int }),
    }),
    /**
     * Takes away what Pakshi made at other companies for this site, before the site is deleted.
     * Another activation makes it again. Answers with what stays.
     */
    HttpApiEndpoint.post("disconnect", "/disconnect", {
      success: Schema.Struct({ webhooks: Schema.Array(LeftWebhook) }),
    }),
    /** A link with which somebody becomes the first owner, or gets back into their account. */
    HttpApiEndpoint.post("linkForOwner", "/owner", {
      payload: Schema.Struct({ email: Schema.String }),
      success: Link,
    }),
    /** A link with which somebody signs in on the site, before its emails can bring a code. */
    HttpApiEndpoint.post("linkForAccount", "/sign-in", {
      payload: Schema.Struct({ email: Schema.String }),
      success: Link,
    }),
    /** On Pakshi Cloud, opens a page of the site that no visitor gets yet. */
    HttpApiEndpoint.get("openCandidate", "/candidate", {
      query: { path: Schema.String },
      success: Schema.Struct({
        status: Schema.Int,
        /** `null` if the site didn't say. */
        version: Schema.NullOr(Schema.String),
        text: Schema.String,
      }),
    }),
  )
  .prefix(deployPath)
  .middleware(OnlyDeployer);

const Texts = Schema.Array(Schema.String);

/** What the modules of a Runtime say about copying their tables. */
const BackupRules = Schema.Struct({
  without: Texts,
  files: Texts,
  afterwards: Texts,
  withoutKey: Texts,
});
export type BackupRules = typeof BackupRules.Type;

/** The number of migrations of each module. */
export const Migrations = Schema.Record(Schema.String, Schema.Int);

/** What a command has to know about this version before it copies a database or fills one. */
export const AboutRuntime = Schema.Struct({
  version: Schema.String,
  migrations: Migrations,
  rules: BackupRules,
});

const file = { query: { key: Schema.String } };

const backup = HttpApiGroup.make("backup")
  .add(
    HttpApiEndpoint.get("about", "/backup", {
      success: AboutRuntime,
    }).annotate(AlsoFor, ["backup", "restore"]),
    /** Says which of these files the bucket has. */
    HttpApiEndpoint.post("knownFiles", "/files/known", {
      payload: Texts,
      success: Texts,
    }).annotate(AlsoFor, ["restore"]),
    /** Answers with the bytes of the file, or with 410 if the bucket doesn't have it. */
    HttpApiEndpoint.get("readFile", "/file", file).annotate(AlsoFor, ["backup"]),
    /** Takes the bytes as the body, with their length, because R2 needs it. */
    HttpApiEndpoint.put("writeFile", "/file", {
      ...file,
      success: Schema.Struct({ key: Schema.String }),
    }).annotate(AlsoFor, ["restore"]),
  )
  .prefix(deployPath)
  .middleware(OnlyDeployer);

/**
 * For `pakshi import`, which brings content and its files from another website. It asks what Studio
 * asks, so `@repo/staff-client` knows the messages and the answers.
 */
const importing = HttpApiGroup.make("importing")
  .add(
    HttpApiEndpoint.post("call", staffCallPath).annotate(AlsoFor, ["import"]),
    HttpApiEndpoint.put("uploadPart", staffUploadPath, {
      params: { id: Schema.String, number: Schema.String },
    }).annotate(AlsoFor, ["import"]),
  )
  .prefix(deployPath)
  .middleware(OnlyDeployer);

/** Everything that a command or Pakshi Cloud asks a Runtime. */
export const DeploymentApi = HttpApi.make("deployment")
  .add(deployment, backup, importing)
  .annotate(HttpApi.PayloadParseOptions, strictly);
