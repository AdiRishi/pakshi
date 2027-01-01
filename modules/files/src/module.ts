import { nightly, defineModule, doing } from "@repo/module/runtime";
import * as Layer from "effect/Layer";
import type * as Redacted from "effect/Redacted";

import { files } from "./contract/index.ts";
import { bringBack, change, remove, replace } from "./library/change.ts";
import { list, lookup, open } from "./library/read.ts";
import { Addresses } from "./serving/addresses.ts";
import { fileRoutes } from "./serving/routes.ts";
import { cleanUp, cleanUpJob } from "./storing/clean-up.ts";
import { filesServiceLayer } from "./storing/files.ts";
import { prepareFiles } from "./storing/folded.ts";
import { Storage, type FileAccounting } from "./storing/storage.ts";
import { migrations } from "./tables.ts";
import { cancelUpload, finishUpload } from "./uploads/finish.ts";
import { startUpload } from "./uploads/send.ts";
import { uploadWhole } from "./uploads/whole.ts";

/** What it uses of its own. */
export type FileServices = Addresses | Storage;

export const filesModule = defineModule(files, {
  migrations,
  backup: {
    // Upload sessions and retries belong to the source site.
    without: ["files_deleted", "files_upload_parts", "files_uploads", "files_upload_receipts"],
    files: `SELECT 'files/' || object AS key, bytes FROM files
      UNION ALL SELECT 'files/' || object, bytes FROM files_former`,
  },
  handlers: {
    upload: uploadWhole,
    start_upload: startUpload,
    finish_upload: finishUpload,
    cancel_upload: cancelUpload,
    list,
    lookup,
    open,
    change,
    replace,
    bring_back: bringBack,
    delete: remove,
  },
  prepare: prepareFiles,
  jobs: [doing(cleanUpJob, () => cleanUp)],
  pages: fileRoutes,
  pagesInPreview: fileRoutes,
  schedules: (site) => [nightly(cleanUpJob, site)],
});

export interface FilesOptions {
  readonly bucket: R2Bucket;
  readonly accounting?: FileAccounting | undefined;
  /** The addresses of private files are signed with a key that is made from it. */
  readonly secret: Redacted.Redacted;
}

export const filesLayer = ({ bucket, secret, accounting }: FilesOptions) =>
  filesServiceLayer.pipe(
    Layer.provideMerge(Layer.mergeAll(Storage.layer(bucket, accounting), Addresses.layer(secret))),
  );
