import { Images } from "@pakshi/runtime";
import type { MediaSize, MediaUploaded } from "@repo/media-contract";
import { inspectImage, InvalidMedia } from "@repo/static-image";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

type Reason = Extract<MediaUploaded, { status: "refused" }>["reason"];
export class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()(
  "Refused",
  { reason: Schema.Literals(["type", "size", "pixels", "unreadable", "quota"]) },
) {}
const refused = (reason: Reason) => new Refused({ reason });

const mostBytes = 8 * 1024 * 1024;
/** Cloudflare Images accepts no longer side than this. */
const longestSide = 12_000;
const widths = { small: 640, large: 1280 } as const satisfies Record<MediaSize, number>;

const inspect = (bytes: ArrayBuffer, original: boolean) =>
  Effect.try({
    try: () => inspectImage(bytes, original),
    catch: (error) => refused(error instanceof InvalidMedia ? error.reason : "unreadable"),
  });

/** Checks an original and makes the copies that pages show, before anything is stored. */
export const prepareImage = Effect.fnUntraced(function* (images: Images["Service"], file: File) {
  if (file.size > mostBytes) return yield* refused("size");
  const body = yield* Effect.promise(() => file.arrayBuffer());
  const bytes = new Uint8Array(body);
  const original = yield* inspect(body, true);
  if (Math.max(original.width, original.height) > longestSide) return yield* refused("pixels");
  const wanted: MediaSize[] = original.width > widths.small ? ["small", "large"] : ["small"];
  const copies = yield* Effect.forEach(
    wanted,
    (size) =>
      Effect.gen(function* () {
        const copy = yield* images.resize(bytes, { width: widths[size] }).pipe(
          Effect.tapError(({ message }) => Effect.logWarning("Cannot resize an image", message)),
          Effect.mapError(({ quota }) => refused(quota ? "quota" : "unreadable")),
        );
        // Refuses a copy that still has the details a camera adds.
        const { width, height } = yield* inspect(new Uint8Array(copy).buffer, false);
        return { size, bytes: copy, width, height };
      }),
    { concurrency: "unbounded" },
  );
  return { bytes, original, copies };
});
