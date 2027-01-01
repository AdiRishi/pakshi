/**
 * Something is wrong, and the text says what to do. The text is the name of a property that nothing
 * has, so the compiler prints it at the start of its answer: Property "…" is missing.
 */
export type Problem<Message extends string> = { readonly [K in Message]: never };

// Infer only keys the caller supplied. This catches mistakes in saved options without suggesting them.
export type RejectOptions<Keys extends string, Names extends string, Message extends string> = {
  [K in Keys & Names]?: Problem<Message>;
};

/** Calling this is a mistake. The text says what to do. */
export interface Unavailable<_Message extends string> {
  readonly unavailable: never;
}

/**
 * Something that can't be called here. Whatever is passed to it is the mistake, so the compiler
 * answers there with the text.
 */
export type Wrong<Message extends string> = (
  use?: Problem<Message>,
  ...rest: unknown[]
) => Unavailable<Message>;

export interface TurnedOff<_Message extends string> {
  readonly turnedOff: never;
}

/** The compiler shows these, and code that isn't type-checked throws them. */
export const advice = {
  accounts: 'Add accounts: { join: "anyone" } to defineSite in src/site.ts.',
  access:
    'Access belongs to accounts. Add accounts: { join: "anyone" } to defineSite in src/site.ts.',
  payments: 'Add payments: { currencies: { GBP: "stripe" } } to defineSite in src/site.ts.',
  noCart: "site.system has no visitor, and a cart belongs to one. Use site.shop in a page.",
  shop: 'Add shop: { deliverTo: ["GB"] } to defineSite in src/site.ts.',
  email: 'Add email: { from: "hello@your-domain.example" } to defineSite in src/site.ts.',
  businessSends:
    "The business sends email, not the visitor. Use site.system.email.send({ to, subject, text }).",
  anybodysAccount:
    "In a page, site.accounts knows only the visitor: current() and save(). Use site.system.accounts for anybody else.",
  search:
    'Add search: { articles: { title: "fullText", body: "fullText" } } to defineSite in src/site.ts, with the collections and fields to look in.',
  menus: 'Add menus: { main: { label: "Main menu" } } to defineSite in src/site.ts.',
  createContent:
    "Only staff publish content, in Studio. Your code prepares a draft with site.system.data.<name>.drafts.create({ ... }). For entries that your code owns, make the collection with records().",
  changeContent:
    "Only staff change what is online. Your code prepares a draft with site.system.data.<name>.drafts.update(id, { ... }). Keep what your code owns in a collection made with records().",
  draftsOfVisitor:
    "Drafts aren't for visitors. Use site.system.data.<name>.drafts, in a handler or for somebody whom your code has checked.",
  deleteContent: "Only staff remove content, in Studio.",
  noCapacity:
    'Add capacity to this collection in src/site.ts, as in capacity: { max: { classId: "places" } }.',
  mixedCounts:
    'The rules of this capacity count different fields, so there isn\'t one number. Give each rule a name, as in { name: "bus", max: 48 }, and ask about one with left("bus").',
  formsAreRead:
    "The answers of a form belong to the business. Visitors send them with <Form>. Read them with site.system.data.",
  noLimit: "A list says how many: list({ limit: 20 }). For all of them use all().",
  plainKey: "A text could be an ID or a slug. Write get({ id }) or get({ slug }).",
  asyncBatch:
    "The changes in a batch can't be async. Read and wait before site.batch, and only write in it.",
} as const;
type Advice = typeof advice;

/** The advice itself, so that the compiler prints the sentence. */
export type Say<Name extends keyof Advice> = Advice[Name];

// A site can change an error's message before rethrowing it. Only the original advice is for the log.
const guidanceByError = new WeakMap<Error, string>();

/** Keep submitted values and paths in the exception only. The advice must be safe for operators. */
export function authorError(guidance: string, error = new Error(guidance)) {
  guidanceByError.set(error, guidance);
  return error;
}

export const adviceFor = <Thrown>(error: Thrown) =>
  error instanceof Error ? guidanceByError.get(error) : undefined;

export function refuseToRun(name: keyof Advice): never {
  throw authorError(advice[name]);
}
