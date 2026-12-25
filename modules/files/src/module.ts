import type { Call, Database, Module, Refusal } from "@repo/runtime";
import { calls } from "@repo/runtime/contract";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Redacted from "effect/Redacted";
import type { SqlError } from "effect/sql/SqlError";

import { FileStaffCalls } from "../contract/index.ts";
import { Files } from "../files.ts";
import { Addresses } from "./addresses.ts";
import { cleanUp, cleanUpJob } from "./clean-up.ts";
import { libraryLayer } from "./library.ts";
import { Storage } from "./storage.ts";
import { migrations } from "./tables.ts";
import { cancelUpload, finishUpload } from "./uploads/finish.ts";
import { startUpload } from "./uploads/send.ts";
import { uploadWhole } from "./uploads/whole.ts";

export { fileRoutes } from "./routes.ts";
export { receivePart, uploadPath } from "./uploads/routes.ts";

const FileJobs = calls(cleanUpJob);

export const filesModule: Module = {
  id: "files",
  migrations,
  staff: FileStaffCalls,
  backup: {
    // Uploads that aren't finished are only in the old bucket.
    without: ["files_deleted", "files_uploads", "files_upload_parts"],
    files: `SELECT 'files/' || id AS key, bytes FROM files`,
  },
  jobs: FileJobs,
  schedules: () => [
    {
      name: "files.clean_up",
      job: cleanUpJob._tag,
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

const StaffLayer = FileStaffCalls.toLayer(
  Effect.gen(function* () {
    const services = yield* Effect.context<Database | Storage | Files>();
    const handle =
      <Input, Output>(
        run: (
          input: Input,
        ) => Effect.Effect<Output, Refusal | SqlError, Database | Storage | Files | Call>,
      ) =>
      (input: Input) =>
        run(input).pipe(Effect.catchTag("SqlError", Effect.die), Effect.provideContext(services));
    return {
      "files.upload": handle(uploadWhole),
      "files.start_upload": handle(startUpload),
      "files.finish_upload": handle(finishUpload),
      "files.cancel_upload": handle(cancelUpload),
    };
  }),
);

export const filesLayer = ({ bucket, images, secret }: FilesOptions) =>
  Layer.mergeAll(
    StaffLayer,
    FileJobs.toLayer({ "files.clean_up": () => Effect.orDie(cleanUp) }),
  ).pipe(
    Layer.provideMerge(libraryLayer),
    Layer.provideMerge(Layer.mergeAll(Storage.layer(bucket, images), Addresses.layer(secret))),
  );
