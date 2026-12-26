import { imageWidths } from "@repo/definition/wire";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { copyKeyOf } from "./copies.ts";

/** The connection ended before the whole part was there. */
class PartBroken extends Schema.TaggedError<PartBroken, { readonly brand: unique symbol }>(
  "@repo/files/PartBroken",
)("PartBroken", { cause: Schema.Defect() }) {}

interface NewPart {
  readonly id: string;
  /** From `startParts`. */
  readonly upload: string;
  readonly number: number;
  readonly body: ReadableStream;
  readonly size: number;
}

/** The bytes of the files. A bucket that fails is a defect, because no caller can do anything. */
export class Storage extends Context.Service<
  Storage,
  {
    readonly put: (id: string, body: Blob) => Effect.Effect<void>;
    readonly read: (id: string, range?: R2Range) => Effect.Effect<R2ObjectBody | null>;
    /** Where the bytes of a file are in the bucket, for an answer that names them. */
    readonly keyOf: (id: string) => string;
    /** Opens a file that arrives in parts, and gives the name that R2 has for the upload. */
    readonly startParts: (id: string) => Effect.Effect<string>;
    /** Gives the tag of the part, which `joinParts` needs. */
    readonly putPart: (part: NewPart) => Effect.Effect<string, PartBroken>;
    /** It does nothing if they are one file already. */
    readonly joinParts: (
      id: string,
      upload: string,
      parts: readonly R2UploadedPart[],
    ) => Effect.Effect<void>;
    readonly dropParts: (id: string, upload: string) => Effect.Effect<void>;
    /** At most 100 files at a time, with their copies. */
    readonly remove: (ids: readonly string[]) => Effect.Effect<void>;
  }
>()("@repo/files/Storage") {
  static readonly layer = (bucket: R2Bucket) => Layer.succeed(Storage, make(bucket));
}

const keyOf = (id: string) => `files/${id}`;
function make(bucket: R2Bucket): Storage["Service"] {
  const get = (key: string, options?: R2GetOptions) =>
    Effect.promise(() => bucket.get(key, options));

  return {
    put: (id, body) => Effect.asVoid(Effect.promise(() => bucket.put(keyOf(id), body))),
    read: (id, range) => get(keyOf(id), range && { range }),
    keyOf,
    startParts: (id) =>
      Effect.promise(async () => (await bucket.createMultipartUpload(keyOf(id))).uploadId),
    putPart: ({ id, upload, number, body, size }) =>
      Effect.tryPromise({
        try: async () => {
          // It fails if there are more or fewer bytes, so half a part never counts as arrived.
          const whole = new FixedLengthStream(size);
          const [part] = await Promise.all([
            bucket.resumeMultipartUpload(keyOf(id), upload).uploadPart(number, whole.readable),
            body.pipeTo(whole.writable),
          ]);
          return part.etag;
        },
        catch: (cause) => new PartBroken({ cause }),
      }),
    joinParts: (id, upload, parts) =>
      Effect.promise(async () => {
        if (await bucket.head(keyOf(id))) return;
        await bucket.resumeMultipartUpload(keyOf(id), upload).complete([...parts]);
      }),
    dropParts: (id, upload) =>
      Effect.promise(() => bucket.resumeMultipartUpload(keyOf(id), upload).abort()),
    remove: (ids) =>
      Effect.promise(() =>
        bucket.delete(
          ids.flatMap((id) => [
            keyOf(id),
            ...imageWidths.map((width) => copyKeyOf(keyOf(id), width)),
          ]),
        ),
      ),
  };
}
