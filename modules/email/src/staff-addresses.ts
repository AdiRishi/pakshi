import type { Area } from "@repo/definition";
import type { TextLanguage } from "@repo/module/runtime";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { SqlError } from "effect/sql/SqlError";

/** A member of staff, as somebody who reads emails. */
export interface StaffReader {
  readonly email: string;
  /** The one that they use Studio in, or `null` until they have chosen one. */
  readonly language: TextLanguage | null;
}

/** Who reads the emails to staff. The staff module knows, because each person chooses in Studio. */
export class StaffAddresses extends Context.Service<
  StaffAddresses,
  {
    /** Everybody who gets what is sent to "staff", or those of them whose role has an area. */
    readonly list: (area?: Area) => Effect.Effect<readonly StaffReader[], SqlError>;
    /** Whoever has this address. Somebody who isn't on the staff has no language either. */
    readonly find: (email: string) => Effect.Effect<StaffReader, SqlError>;
  }
>()("@repo/email/StaffAddresses") {}
