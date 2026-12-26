import { call, calls } from "@repo/module/contract";
import * as Schema from "effect/Schema";

/** The entry that a file ends up in has a line in the activity log, and the file by itself has none. */
const staff = { can: "any staff" } as const;

/** From the field that a file is for. An image can have 20 MB. */
const Accepts = Schema.Struct({
  image: Schema.Boolean,
  types: Schema.NullOr(Schema.Array(Schema.String)),
  maxMb: Schema.NullOr(Schema.Finite),
});

const Uploaded = Schema.Struct({
  /** For `{ $image: { id, alt } }` or `{ $stored: { id } }` in the values of an entry. */
  id: Schema.String,
  /** For Studio, for an hour. */
  url: Schema.String,
  name: Schema.String,
  type: Schema.String,
  bytes: Schema.Int,
  /** 0 for anything but an image. */
  width: Schema.Int,
  height: Schema.Int,
});

/**
 * Uploads by staff, up to 5 GB. A small file comes with one call. A larger one travels in parts of
 * the same size, and each goes from the browser to the bucket without waiting in between. `upload`
 * of `@repo/staff-client` does all of it, and nothing else has to use these calls.
 *
 * A file that nothing uses goes away after a day.
 */
export const FileStaffCalls = calls(
  /** Saves the file that comes with the call, of at most `mostInOneGo` bytes. */
  call("files.upload", { input: { accepts: Accepts }, output: Uploaded, staff, log: "never" }),
  /**
   * Starts an upload, or goes on with one. The same person who starts the same file again gets the
   * upload that they left, up to six days later. The file is refused here if it doesn't fit.
   */
  call("files.start_upload", {
    input: {
      name: Schema.String,
      /** The MIME type that the browser gives. */
      type: Schema.String,
      bytes: Schema.Int,
      /** `lastModified` of the file, to know it again. */
      modified: Schema.Int,
      accepts: Accepts,
    },
    output: Schema.Struct({
      id: Schema.String,
      /** Send the rest as `PUT /staff/uploads/<id>/<number>`, from number 1, each with this size. */
      partBytes: Schema.Int,
      /** The numbers of the parts that are there already. */
      arrived: Schema.Array(Schema.Int),
    }),
    staff,
    log: "never",
  }),
  /** Once every part is there. */
  call("files.finish_upload", {
    input: { id: Schema.String },
    output: Uploaded,
    staff,
    log: "never",
  }),
  call("files.cancel_upload", {
    input: { id: Schema.String },
    output: Schema.Null,
    staff,
    log: "never",
  }),
);
