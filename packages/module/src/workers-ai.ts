import type { Ai } from "@cloudflare/workers-types";
import * as Context from "effect/Context";

/** Only the Runtime knows the recording. The host can start one submission before the lease ends. */
export interface AudioService {
  submit(
    seconds: number,
    deadline: number,
    start: () => Promise<void>,
  ): Promise<
    { kind: "started" } | { kind: "wait"; roomAt: number | null } | { kind: "unavailable" }
  >;
}

/** Cloudflare's models. A computer without them has `null`. */
export class WorkersAi extends Context.Service<
  WorkersAi,
  {
    readonly ai: Ai;
    /** How long a site may let them listen each day, where its host pays. `null` where the owner does. */
    readonly hoursHeardADay: number | null;
  } | null
>()("@repo/module/WorkersAi") {}
