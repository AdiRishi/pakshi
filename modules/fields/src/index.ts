/** What the value of a field may be, and how it is stored: for collections, accounts and products. */
export { asText, textIn } from "./as-text.ts";
export { problemsIn } from "./check.ts";
export {
  type FileUse,
  type FoundFile,
  decode,
  describeImage,
  filesIn,
  itemsIn,
  readText,
  readTranscript,
  storedOr,
} from "./decode.ts";
export { encode } from "./encode.ts";
export {
  type Filtered,
  type Test,
  type TestWriter,
  boundFilter,
  conditionsOf,
  isComparable,
  readTests,
} from "./filters.ts";
export { findFiles } from "./find-files.ts";
export { plainText } from "./rich-text.ts";
export { withoutUnfinished } from "./unfinished.ts";
export type { Stored, Values } from "./values.ts";
export { clockTimeOf, momentOf } from "./clock-time.ts";
export { keyOf, nameFromSql, nameInSql } from "./keys.ts";
export { inPlainWords, plainWords } from "./plain-words.ts";
export { type Problem, inside, problemAt, refuseProblems } from "./problems.ts";
export { wordsFor, type Reason } from "./reasons.ts";
export {
  type Scalar,
  adviceForMissing,
  describeValue,
  fallbackOf,
  fromScalar,
  holdsMany,
  isOptional,
  needsValue,
  textOf,
  toScalar,
} from "./scalars.ts";
export { toSlug } from "./slugs.ts";
export { readAll, readGiven } from "./read.ts";
export { canNameFiles, namedFiles } from "./named-files.ts";
