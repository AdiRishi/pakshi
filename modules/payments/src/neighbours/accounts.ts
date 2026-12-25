import type { Call, Refusal } from "@repo/runtime";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { SqlError } from "effect/sql/SqlError";

export interface Person {
  readonly id: string;
  readonly email: string;
  readonly name: string | null;
}

/** Who is signed in. `modules/accounts` replaces this. */
export class People extends Context.Service<
  People,
  {
    readonly current: Effect.Effect<Person | null, SqlError, Call>;
    readonly get: (id: string) => Effect.Effect<Person | null, SqlError | Refusal, Call>;
  }
>()("@repo/payments/People") {}
