import { BuildId } from "@repo/deploy/shared";
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as Schema from "effect/Schema";

import { NeedsPermission, OnProject, params, projectPath, WithLogin } from "./access.ts";
import { NotNow, Refused } from "./errors.ts";
import { Commit } from "./source.ts";

const error = [Refused, NotNow] as const;

/** Where a project's Runtime is, and the headers with which it takes orders for one purpose, for 15 minutes. */
const Door = Schema.Struct({
  url: Schema.String,
  headers: Schema.Record(Schema.String, Schema.String),
});
const Restore = Schema.Struct({
  build: BuildId,
  backup: Schema.String.check(Schema.isUUID()),
  /** Where the source of the build was saved. */
  commit: Schema.optionalKey(Commit),
});
export type Restore = typeof Restore.Type;

const SecretNames = Schema.Struct({
  site: Schema.Array(Schema.String),
  runtime: Schema.Array(Schema.String),
});

/**
 * What a command does with a project's data. The data itself goes between the command and the
 * project's Runtime, which alone can open the database. The Cloud site only says where that is, and
 * gives a key that works for one purpose.
 */
export const data = HttpApiGroup.make("data")
  .add(
    HttpApiEndpoint.post("openImportDoor", "/import/door", {
      params,
      success: Door,
      error,
    }).annotate(NeedsPermission, "data.import"),
    /** A link with which somebody signs in on the project's site without a code. */
    HttpApiEndpoint.post("signInLink", "/sign-in", {
      params,
      payload: Schema.Struct({ email: Schema.String }),
      success: Schema.Struct({ url: Schema.String, expiresAt: Schema.Date }),
      error,
    }).annotate(NeedsPermission, "accounts.signInLink"),

    HttpApiEndpoint.post("planBackup", "/backup", {
      params,
      success: Schema.Struct({
        release: Schema.Int,
        secrets: SecretNames,
      }),
      error,
    }).annotate(NeedsPermission, "data.export"),
    HttpApiEndpoint.post("openErasureDoor", "/backup/erasures", {
      params,
      success: Door,
      error,
    }).annotate(NeedsPermission, "data.export"),
    HttpApiEndpoint.post("openBackupDoor", "/backup/door", {
      params,
      success: Door,
      error,
    }).annotate(NeedsPermission, "data.export"),
    /**
     * Answers with Cloudflare's own copy of the project's database at one moment, as a ZIP. Nobody
     * waits for it: the project doesn't notice. Only the platform's token can ask Cloudflare for it.
     */
    HttpApiEndpoint.post("exportDatabase", "/backup/database", {
      params,
      /** The moment, as the project's Runtime names the one of now. Cloudflare has it two minutes later. */
      payload: Schema.Struct({ bookmark: Schema.String }),
      success: HttpApiSchema.StreamUint8Array({ contentType: "application/zip" }),
      error,
    }).annotate(NeedsPermission, "data.export"),

    /**
     * Makes a project ready for a backup, for this build. It returns at once, and `status` says how far
     * it is. Then the data can come, until `finishRestore`. It is safe to repeat.
     */
    HttpApiEndpoint.post("startRestore", "/restore", {
      params,
      payload: Restore,
      /** The secrets that the project has. */
      success: SecretNames,
      error,
    }).annotate(NeedsPermission, "data.restore"),
    HttpApiEndpoint.post("openRestoreDoor", "/restore/door", {
      params,
      success: Door,
      error,
    }).annotate(NeedsPermission, "data.restore"),
    /** All data is there, so the build of `startRestore` can go online. */
    HttpApiEndpoint.post("finishRestore", "/restore/finish", {
      params,
      payload: Restore,
      error,
    }).annotate(NeedsPermission, "data.restore"),

    /**
     * It returns at once, and `status` says how far it is. The command makes the ID, so that the same
     * call can come twice, and knows its rewind by it.
     */
    HttpApiEndpoint.post("rewind", "/rewind", {
      params,
      payload: Schema.Struct({ id: Schema.String.check(Schema.isUUID()), to: Schema.Date }),
      error,
    }).annotate(NeedsPermission, "data.rewind"),
  )
  .prefix(`${projectPath}/data`)
  .middleware(OnProject)
  .middleware(WithLogin);
