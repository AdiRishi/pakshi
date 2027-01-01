import { imageWidths } from "@repo/definition/wire";
import { log, type Refusal, staffRefusal } from "@repo/module/runtime";
import type { HostedStorage } from "@repo/module/usage";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { forVisitors } from "../texts/index.ts";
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

export type FileAccounting = Pick<HostedStorage, "reserve" | "retain" | "release">;

/** The bytes of the files. A bucket that fails is a defect, because no caller can do anything. */
export class Storage extends Context.Service<
  Storage,
  {
    readonly reserve: (id: string, bytes: number) => Effect.Effect<void, Refusal>;
    readonly retain: (id: string, bytes: number) => Effect.Effect<void>;
    readonly release: (id: string) => Effect.Effect<void>;
    readonly put: (id: string, body: Blob) => Effect.Effect<number>;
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
    ) => Effect.Effect<number>;
    readonly dropParts: (id: string, upload: string) => Effect.Effect<void>;
    /** At most 100 files at a time, with their copies. */
    readonly remove: (ids: readonly string[]) => Effect.Effect<void>;
  }
>()("@repo/files/Storage") {
  static readonly layer = (bucket: R2Bucket, accounting?: FileAccounting) =>
    Layer.succeed(Storage, make(bucket, accounting));
}

const keyOf = (id: string) => `files/${id}`;
function make(bucket: R2Bucket, accounting?: FileAccounting): Storage["Service"] {
  const get = (key: string, options?: R2GetOptions) =>
    Effect.promise(() => bucket.get(key, options));

  const report = (send: (meter: FileAccounting) => Promise<void>) =>
    accounting
      ? Effect.tryPromise(() => send(accounting)).pipe(
          Effect.catch(() =>
            log.warning("Could not confirm file storage. The next inventory will check R2."),
          ),
        )
      : Effect.void;

  return {
    reserve: Effect.fnUntraced(function* (id, bytes) {
      if (!accounting) return;
      const unavailable = () => staffRefusal("condition", forVisitors.said("file.unavailable"));
      const decision = yield* Effect.tryPromise({
        try: () => accounting.reserve(id, bytes),
        catch: unavailable,
      });
      if (decision === "full")
        return yield* staffRefusal("condition", forVisitors.said("file.full"));
      if (decision !== "reserved") return yield* unavailable();
    }),
    release: (id) => report((meter) => meter.release([id])),
    retain: (id, bytes) => report((meter) => meter.retain(id, bytes)),
    put: (id, body) =>
      Effect.promise(async () => {
        const stored = await bucket.put(keyOf(id), body, {});
        if (stored.size !== body.size) throw new Error("The bucket stored a different size.");
        return stored.size;
      }),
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
        const stored =
          (await bucket.head(keyOf(id))) ??
          (await bucket.resumeMultipartUpload(keyOf(id), upload).complete([...parts]));
        return stored.size;
      }),
    dropParts: (id, upload) =>
      Effect.promise(async () => {
        if (await bucket.head(keyOf(id))) return false;
        await bucket.resumeMultipartUpload(keyOf(id), upload).abort();
        return !(await bucket.head(keyOf(id)));
      }).pipe(
        Effect.flatMap((gone) => (gone ? report((meter) => meter.release([id])) : Effect.void)),
      ),
    remove: (ids) =>
      Effect.promise(() =>
        bucket.delete(
          ids.flatMap((id) => [
            keyOf(id),
            ...imageWidths.map((width) => copyKeyOf(keyOf(id), width)),
          ]),
        ),
      ).pipe(Effect.andThen(report((meter) => meter.release(ids)))),
  };
}
