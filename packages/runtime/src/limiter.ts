import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** Cloudflare's rate limiter, against spam and abuse. Its counts are approximate. */
export class Limiter extends Context.Service<
  Limiter,
  {
    /**
     * `false` after about 20 calls in a minute with the same key at one Cloudflare location.
     * Name the action in the key, as in `submit:<address>`.
     */
    readonly allow: (key: string) => Effect.Effect<boolean>;
  }
>()("runtime/Limiter") {}
