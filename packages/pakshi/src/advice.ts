/** Something is wrong, and the text says what to do. */
export interface Problem<_Message extends string> {
  readonly [problem]: never;
}
declare const problem: unique symbol;

/** Calling this is a mistake. The text says what to do. */
export interface Unavailable<_Message extends string> {
  readonly unavailable: never;
}

export interface TurnedOff<_Message extends string> {
  readonly turnedOff: never;
}

/** The compiler shows these, and code that isn't type-checked throws them. */
export const advice = {
  accounts: 'Add accounts: { join: "anyone" } to defineSite in src/site.ts.',
  access:
    'Access belongs to accounts. Add accounts: { join: "anyone" } to defineSite in src/site.ts.',
  payments: 'Add payments: { currencies: { GBP: "stripe" } } to defineSite in src/site.ts.',
  shop: 'Add shop: { deliverTo: ["GB"] } to defineSite in src/site.ts.',
  email: 'Add email: { from: "hello@your-domain.example" } to defineSite in src/site.ts.',
  search:
    'Add search: { articles: ["title", "body"] } to defineSite in src/site.ts, with the collections and fields to look in.',
  createContent:
    "Only staff write content, in Studio. If your code writes this, make the collection with records().",
  changeContent:
    "Only staff change content. Keep what your code changes in a collection made with records().",
  deleteContent: "Only staff remove content, in Studio.",
  noCapacity:
    'Add capacity to this collection in src/site.ts, as in capacity: { max: { classId: "places" } }.',
  mixedCounts:
    'The rules of this capacity count different fields, so there isn\'t one number. Give each rule a name, as in { name: "bus", max: 48 }, and ask about one with left("bus").',
  notOwned:
    "Add owned: true to this collection in src/site.ts, so that each record belongs to an account.",
  asyncBatch:
    "The changes in a batch can't be async. Read and wait before site.batch, and only write in it.",
} as const;
type Advice = typeof advice;

/** The advice itself, so that the compiler prints the sentence. */
export type Say<Name extends keyof Advice> = Advice[Name];

export function refuseToRun(name: keyof Advice): never {
  throw new Error(advice[name]);
}
