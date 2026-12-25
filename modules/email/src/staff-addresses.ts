import type { Area } from "@repo/runtime/contract";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { SqlError } from "effect/sql/SqlError";

/** Who reads an email to "staff". The staff module knows, because each person chooses in Studio. */
export class StaffAddresses extends Context.Service<
  StaffAddresses,
  {
    /** All of them, or those whose role has an area. */
    readonly list: (area?: Area) => Effect.Effect<readonly string[], SqlError>;
  }
>()("@repo/email/StaffAddresses") {}
