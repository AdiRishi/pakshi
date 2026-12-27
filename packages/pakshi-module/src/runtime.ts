import type { Call, GivenServices, Module, Modules } from "@repo/module/added";
import type { AddedOperationName, AnyOperations, Contract } from "@repo/module/contract";
import { ask as askRuntime, type Database, type Refusal } from "@repo/module/runtime";
import type * as Effect from "effect/Effect";

/** What works beside the data, in the Runtime. The default export of "./runtime" is a `defineModule`. */
export {
  answerTo,
  checkLimit,
  checkRows,
  Database,
  doing,
  isOneOf,
  letOthersIn,
  type Migrations,
  nightly,
  readPage,
  Refusal,
  rowsOf,
  type Schedule,
  transaction,
} from "@repo/module/runtime";
export { Call, defineModule, Jobs, type Modules, optionsOf, Site } from "@repo/module/added";
export { newSecret } from "@repo/definition/values";

export type { Module };
export type FindAttention<Services extends GivenServices | Call> = NonNullable<
  Module<Services>["attention"]
>;

/** Ask as the business. An installed module cannot ask for a staff-only operation. */
export const ask: <Operations extends AnyOperations, Name extends AddedOperationName<Operations>>(
  contract: Contract<string, Operations>,
  name: Name,
  input: Operations[Name]["input"]["Type"],
) => Effect.Effect<Operations[Name]["output"]["Type"], Refusal, Modules | Call | Database> =
  askRuntime;
