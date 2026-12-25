import type { Ai } from "@cloudflare/workers-types";
import * as Context from "effect/Context";

/** Cloudflare's models. A computer without them has `null`. */
export class WorkersAi extends Context.Service<
  WorkersAi,
  {
    readonly ai: Ai;
    /** How long a site may let them listen each day, where its host pays. `null` where the owner does. */
    readonly hoursHeardADay: number | null;
  } | null
>()("@repo/module/WorkersAi") {}
