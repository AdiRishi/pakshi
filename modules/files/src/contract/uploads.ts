import { operation } from "@repo/module/contract";
import * as Schema from "effect/Schema";

/** The entry that a file ends up in has a line in the activity log, and the file by itself has none. */
const byStaff = { who: { staff: { can: "any staff" } }, waits: true, log: "never" } as const;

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
 * of `@repo/staff-client` does all of it, and nothing else has to use these.
 *
 * A file that nothing uses goes away after a day.
 */
export const uploads = {
  /** It has at most `mostInOneGo` bytes. */
  upload: operation({
    says: "Saves the file that comes with it.",
    input: { accepts: Accepts },
    output: Uploaded,
    ...byStaff,
  }),
  /**
   * The same person who starts the same file again gets the upload that they left, up to six days
   * later. The file is refused here if it doesn't fit.
   */
  start_upload: operation({
    says: "Starts the upload of a large file, or goes on with one.",
    input: {
      name: Schema.String,
      /** The MIME type that the browser gives. */
      type: Schema.String,
      bytes: Schema.Int.check(Schema.isGreaterThan(0)),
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
    ...byStaff,
  }),
  /** The uploader may retry for six days while the same bytes are still available. */
  finish_upload: operation({
    says: "Makes a file of the parts, once every one of them is there.",
    input: { id: Schema.String },
    output: Uploaded,
    ...byStaff,
  }),
  cancel_upload: operation({
    says: "Throws away what has arrived of a large file.",
    input: { id: Schema.String },
    output: Schema.Null,
    ...byStaff,
  }),
};
