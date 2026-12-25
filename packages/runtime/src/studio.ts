import * as Context from "effect/Context";
import * as Layer from "effect/Layer";

/** Studio, for an email that sends a member of staff there. */
export class Studio extends Context.Service<
  Studio,
  {
    /** The whole address of one of its pages, such as "/messages/enquiries". */
    readonly linkTo: (page: `/${string}`) => string;
  }
>()("@repo/runtime/Studio") {
  /** `address` is the Runtime's own, because Studio is there and not on the site's domain. */
  static readonly layer = (address: string) =>
    Layer.succeed(Studio, { linkTo: (page) => new URL(`/studio${page}`, address).href });
}
