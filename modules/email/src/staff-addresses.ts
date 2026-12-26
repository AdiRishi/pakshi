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

/**
 * Staff choose in Studio whether to receive emails. Their permissions depend on the current release.
 *
 * @effect-expect-leaking Call
 */
export class StaffAddresses extends Context.Service<
  StaffAddresses,
  {
    /** Subscribers who have the permission, optionally limited to one address for delivery. */
    readonly list: (
      permission?: Permission,
      email?: string,
    ) => Effect.Effect<readonly StaffReader[], SqlError | Schema.SchemaError, Call>;
    /** Whoever has this address. Somebody who isn't on the staff has no language either. */
    readonly find: (
      email: string,
    ) => Effect.Effect<StaffReader, SqlError | Schema.SchemaError, Call>;
  }
>()("@repo/email/StaffAddresses") {}
