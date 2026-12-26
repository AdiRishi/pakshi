import type { Permission } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import type { Call, Chosen, Refusal } from "@repo/module/runtime";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { ViewedList } from "../contract/views.ts";

/**
 * What the door of Studio knows about the lists of all modules.
 *
 * @effect-expect-leaking Call
 */
export class Doors extends Context.Service<
  Doors,
  {
    /** What somebody needs for this list. It refuses whoever may not open it. */
    readonly open: (list: ViewedList) => Effect.Effect<Permission | null, Refusal, Call>;
    /** What the list finds for a question. It refuses what this person may not ask. */
    readonly choose: (list: string, asked: Json) => Effect.Effect<Chosen, Refusal, Call>;
  }
>()("@repo/staff/Doors") {}
