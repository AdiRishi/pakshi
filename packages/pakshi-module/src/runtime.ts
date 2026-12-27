import type { Module } from "@repo/module/added";

/** What works beside the data, in the Runtime. The default export of "./runtime" is a `defineModule`. */
export {
  answerTo,
  ask,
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
export type FindAttention<Services> = NonNullable<Module<Services>["attention"]>;
