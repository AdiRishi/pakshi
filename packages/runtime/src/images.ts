import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export class ImageError extends Schema.TaggedError<ImageError, { readonly brand: unique symbol }>()(
  "ImageError",
  {
    message: Schema.String,
    /** The account has made every copy that its Cloudflare Images plan allows this month. */
    quota: Schema.Boolean,
  },
) {}

/** Cloudflare Images. Locally a simulator does the same work offline. */
export class Images extends Context.Service<
  Images,
  {
    /**
     * Makes a WebP copy that is at most this many pixels wide. The copy is upright and has none
     * of the details a camera adds, such as the location. Cloudflare counts each width of an
     * image once a month, so store the copy instead of making it for every visitor.
     */
    readonly resize: (
      image: Uint8Array,
      options: { readonly width: number },
    ) => Effect.Effect<Uint8Array, ImageError>;
  }
>()("runtime/Images") {}
