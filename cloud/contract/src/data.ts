import { BuildId } from "@repo/deploy/shared";
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as Schema from "effect/Schema";

import { OnProject, params, projectPath, WithLogin } from "./access.ts";
import { NotNow, Refused } from "./errors.ts";
import { NeedsRole } from "./roles.ts";
import { Commit } from "./source.ts";

const error = [Refused, NotNow] as const;

/** Where a project's Runtime is, and the headers with which it takes orders for one purpose, for 15 minutes. */
const Door = Schema.Struct({
  url: Schema.String,
  headers: Schema.Record(Schema.String, Schema.String),
});
const SecretNames = Schema.Struct({
  site: Schema.Array(Schema.String),
  runtime: Schema.Array(Schema.String),
});

/**
 * What a command does with a project's data. Files and content go between the command and the
 * project's Runtime. Only the database needs the Cloud site in between, and a command never gets what
 * opens it.
 */
export const data = HttpApiGroup.make("data")
  .add(
    HttpApiEndpoint.post("openImportDoor", "/import/door", {
      params,
      success: Door,
      error,
    }).annotate(NeedsRole, "developer"),
    /** A link with which somebody signs in on the project's site without a code. */
    HttpApiEndpoint.post("signInLink", "/sign-in", {
      params,
      payload: Schema.Struct({ email: Schema.String }),
      success: Schema.Struct({ url: Schema.String, expiresAt: Schema.Date }),
      error,
    }).annotate(NeedsRole, "developer"),

    HttpApiEndpoint.post("planBackup", "/backup", {
      params,
      success: Schema.Struct({
        release: Schema.Int,
        /** The size of the database. */
        bytes: Schema.Int,
        secrets: SecretNames,
      }),
      error,
    }).annotate(NeedsRole, "admin"),
    HttpApiEndpoint.post("openBackupDoor", "/backup/door", {
      params,
      success: Door,
      error,
    }).annotate(NeedsRole, "admin"),
    HttpApiEndpoint.post("listFiles", "/backup/files", {
      params,
      success: Schema.Array(Schema.Struct({ key: Schema.String, bytes: Schema.Int })),
      error,
    }).annotate(NeedsRole, "admin"),
    /** The site waits until this answers. The address works for an hour. */
    HttpApiEndpoint.post("exportDatabase", "/backup/database", {
      params,
      success: Schema.Struct({ takenAt: Schema.Int, address: Schema.String }),
      error,
    }).annotate(NeedsRole, "admin"),

    /**
     * Makes a project ready for a backup, for this build. It returns at once, and `status` says how far
     * it is. Then the data can come, until `finishRestore`. It is safe to repeat.
     */
    HttpApiEndpoint.post("startRestore", "/restore", {
      params,
      payload: Schema.Struct({
        build: BuildId,
        backup: Schema.String,
        /** Where the source of the build was saved. */
        commit: Schema.optionalKey(Commit),
      }),
      /** The secrets that the project has. */
      success: SecretNames,
      error,
    }).annotate(NeedsRole, "admin"),
    HttpApiEndpoint.post("openRestoreDoor", "/restore/door", {
      params,
      success: Door,
      error,
    }).annotate(NeedsRole, "admin"),
    /** Runs statements as one transaction in the database of a project that is being restored. */
    HttpApiEndpoint.post("fillDatabase", "/restore/database", {
      params,
      payload: Schema.Struct({
        statements: Schema.Array(
          Schema.Struct({
            sql: Schema.String,
            params: Schema.optionalKey(Schema.Array(Schema.Json)),
          }),
        ),
      }),
      /** The rows of each statement. */
      success: Schema.Array(Schema.Array(Schema.Array(Schema.Json))),
      error,
    }).annotate(NeedsRole, "admin"),
    /** All data is there, so the build of `startRestore` can go online. */
    HttpApiEndpoint.post("finishRestore", "/restore/finish", { params, error }).annotate(
      NeedsRole,
      "admin",
    ),

    /**
     * It returns at once, and `status` says how far it is. The command makes the ID, so that the same
     * call can come twice, and knows its rewind by it.
     */
    HttpApiEndpoint.post("rewind", "/rewind", {
      params,
      payload: Schema.Struct({ id: Schema.String.check(Schema.isUUID()), to: Schema.Date }),
      error,
    }).annotate(NeedsRole, "admin"),
  )
  .prefix(`${projectPath}/data`)
  .middleware(OnProject)
  .middleware(WithLogin);
