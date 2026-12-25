import type { Module } from "@repo/runtime";
import { call, calls } from "@repo/runtime/contract";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { Addresses } from "./addresses.ts";
import { cleanUp } from "./clean-up.ts";
import { libraryLayer } from "./library.ts";
import { Storage } from "./storage.ts";
import { migrations } from "./tables.ts";

export { fileRoutes } from "./routes.ts";

const FileJobs = calls(call("files.clean_up", { input: {}, output: Schema.Void }));

export const filesModule: Module = {
  id: "files",
  migrations,
  backup: {
    without: ["files_deleted"],
    files: `SELECT 'files/' || id AS key, bytes FROM files`,
  },
  jobs: FileJobs,
  schedules: () => [
    {
      name: "files.clean_up",
      job: "files.clean_up",
      payload: {},
      cron: "17 * * * *",
      timeZone: "UTC",
    },
  ],
};

export interface FilesOptions {
  readonly bucket: R2Bucket;
  readonly images: ImagesBinding;
  /** The addresses of private files are signed with a key that is made from it. */
  readonly secret: Redacted.Redacted;
}

export const filesLayer = ({ bucket, images, secret }: FilesOptions) =>
  Layer.mergeAll(
    libraryLayer,
    FileJobs.toLayer({ "files.clean_up": () => Effect.orDie(cleanUp) }),
  ).pipe(
    Layer.provideMerge(Layer.mergeAll(Storage.layer(bucket, images), Addresses.layer(secret))),
  );
