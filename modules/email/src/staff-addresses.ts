import type { Permission } from "@repo/definition";
import type { Call, TextLanguage } from "@repo/module/runtime";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import type { SqlError } from "effect/sql/SqlError";

/** A member of staff, as somebody who reads emails. */
export interface StaffReader {
  readonly email: string;
  /** The one that they use Studio in, or `null` until they have chosen one. */
  readonly language: TextLanguage | null;
  /** What their role lets them do, or `null` for an address that isn't of anybody on the staff. */
  readonly permissions: readonly Permission[] | null;
}

/** Who reads the emails to staff. The staff module knows, because each person chooses in Studio. */
export class StaffAddresses extends Context.Service<
  StaffAddresses,
  {
    /** Everybody who gets what is sent to "staff", or those of them who have a permission. */
    readonly list: (
      permission?: Permission,
    ) => Effect.Effect<readonly StaffReader[], SqlError | Schema.SchemaError, Call>;
    /** Whoever has this address. Somebody who isn't on the staff has no language either. */
    readonly find: (
      email: string,
    ) => Effect.Effect<StaffReader, SqlError | Schema.SchemaError, Call>;
  }
>()("@repo/email/StaffAddresses") {}
