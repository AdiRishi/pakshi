/** What the value of a field may be, and how it is stored: for collections, accounts and products. */
export {
  foldedValues,
  foldedIn,
  identifier,
  literal,
  isSearchText,
  searchableIn,
  searchPhrase,
  textIndex,
} from "./stored/search.ts";
export { loggedFields } from "./text/logged.ts";
export { asText, textIn } from "./text/as-text.ts";
export { partsOfAddress } from "./address.ts";
export { changesHiddenLinks, checkLocked, refuseUnseenAmounts, withHiddenValues } from "./locks.ts";
export {
  amountsOf,
  changeWithin,
  fieldsWithin,
  holdsMoney,
  isMoney,
  withoutDropped,
  withoutMoney,
} from "./money.ts";
export { shapeProblems, problemsIn } from "./checking/check.ts";
export { privateLeftOut } from "./checking/left-out.ts";
export {
  type FileUse,
  type FoundFile,
  isOutdated,
  decode,
  describeImage,
  filesIn,
  itemsIn,
  readText,
  readTranscript,
  storedOr,
} from "./stored/decode.ts";
export { encode } from "./stored/encode.ts";
export { acceptsOf, misfit } from "./stored/accepts.ts";
export {
  type Filtered,
  type Test,
  type TestWriter,
  projectedReference,
  boundFilter,
  conditionsOf,
  isComparable,
  readTests,
} from "./stored/filters.ts";
export { chooseIn, inOrderOf, type MoneyTable, pageOfIds } from "./stored/money-list.ts";
export { asRead, wordsAsRead } from "./stored/as-read.ts";
export { copyValues } from "./stored/copy.ts";
export { findFiles } from "./stored/find-files.ts";
export { plainText } from "./text/rich-text.ts";
export { withoutUnfinished } from "./checking/unfinished.ts";
export { Stored, storedInside, type StoredValue, type Values } from "./stored/values.ts";
export { clockTimeOf, momentOf } from "./text/clock-time.ts";
export { fromText } from "./text/from-text.ts";
export {
  ScopeBinding,
  ScopeChange,
  scopeBindings,
  scopeChanges,
  directoriesOf,
  storageKind,
} from "./stored/scopes.ts";
export { keyOf, nameFromSql, nameInSql } from "./stored/keys.ts";
export { forPeople, saidAt, saidTo } from "./checking/for-people.ts";
export { type Problem, inside, itemLabel, problemAt, refuseProblems } from "./checking/problems.ts";
export { forDeveloper, sayTo, type Reason } from "./checking/reasons.ts";
export {
  type Scalar,
  adviceForMissing,
  describeValue,
  fallbackOf,
  fromScalar,
  holdsMany,
  isNothing,
  isNothingInSql,
  needsValue,
  phoneNumber,
  textOf,
  toScalar,
} from "./stored/scalars.ts";
export { toSlug } from "./text/slugs.ts";
export { readAll, readGiven } from "./checking/read.ts";
export {
  addressesIn,
  canNameFiles,
  changeLinksIn,
  linksWithin,
  namedFiles,
  withoutFiles,
} from "./stored/named-files.ts";
