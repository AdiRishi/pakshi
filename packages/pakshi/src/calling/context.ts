import { AsyncLocalStorage } from "node:async_hooks";

import type { CallMessage } from "@repo/definition/wire";
import { authorError, type Seo, type Value } from "@repo/module/site";

import type { PostedForm } from "../page/typed.ts";
import type { Scope } from "../scope.ts";
import type { Work } from "../worker/log.ts";
import type { WordsOfStaff } from "../worker/questions.ts";
import type { CallResult } from "./calls.ts";
import type { WorkflowsBinding } from "./cloudflare-workflows.ts";
import type { NewCookie } from "./cookies.ts";

export type Visitor = NonNullable<CallMessage["visitor"]>;

/** What belongs to one request, or to one run of a handler. */
export interface Context {
  /** For the log, which has the same ID in the Runtime. */
  readonly work: Work;
  /** For code that isn't given the site, such as a query. */
  readonly site: Pick<Scope, "ask" | "definition">;
  /** Sends a request to the Runtime Worker. */
  readonly askRuntime: (makeRequest: () => Request) => Promise<Response>;
  /** Looks up a secret of the site among the Worker's bindings. */
  readonly findSecret: (name: string) => string | undefined;
  /** A deployment only makes the binding for a site that has workflows. */
  readonly workflows: WorkflowsBinding | undefined;
  readonly workflowAttempt?: (restart: boolean) => Promise<void>;
  /** Somebody looks at a draft, or at a build that visitors don't get, so nothing may change. */
  readonly onlyLooks: boolean;
  /** Which deployment is answering, when Cloudflare gives it a version. */
  readonly version?: string;
  /**
   * The site's own address, such as `https://saanjh.example`. `null` in an app whose own handler runs
   * without a request, if `pakshi.json` has no address.
   */
  readonly origin: string | null;
  /** Whether a browser only opens an address, which any link can lead to. */
  readonly isOpened: boolean;
  /** The page that the visitor is on, to come back to it. */
  readonly page: string;
  /** The page of the site that they were on before this one. */
  readonly cameFrom: string | null;
  /** The country that a visitor is probably in, as Cloudflare says it: "IN". */
  readonly country: string | null;
  /** The languages that the visitor reads, as a browser writes them. */
  readonly reads: string;
  /** `null` in a handler. */
  readonly visitor: Visitor | null;
  /** Whose session it is, once a query of the page has asked. */
  account?: Promise<CallResult<"accounts.current">>;
  /** What staff write for the forms of the site. It is there when the page renders. */
  words: WordsOfStaff;
  /** The same while the queries of the page run. `prepareRouter` waits for it before the page renders. */
  readonly wordsAsked?: Promise<WordsOfStaff>;
  /** Whether the Runtime kept something under the ID of a visitor who isn't signed in. */
  guestIsUsed: boolean;
  /** The site's routes, when a search engine asks for the sitemap. */
  routes?: readonly string[];
  /** Installed by the router for a page it can name. */
  countPage?: (request: Request, response: Response) => void;
  /** Whether the address of the page opens something private, such as an order. */
  hasPrivateLink: boolean;
  /** Whether `<NoScripts />` is on the page, so the browser gets no JavaScript. */
  hasNoScripts: boolean;
  /** The form that a browser without JavaScript has just sent to this page. */
  posted: PostedForm | null;
  /** Which form it sent before it came here, if that worked. The page says so once. */
  readonly done: string | null;
  /** What the server calls the account that this browser had last, or `null` if it had none. */
  readonly lastAccount: string | null;
  /** The cookies that only the Runtime reads: how far a sign-in is, and what goes on after it. */
  readonly signingIn: string | null;
  readonly waiting: string | null;
  /** What the entries say about their pages that the queries of this request have read. */
  readonly heads: HeadAt[];
  /** What the answer leaves in the browser. A text is a whole `Set-Cookie` header of the Runtime. */
  readonly newCookies: (NewCookie | string)[];
  /** Names one event or job, and stays the same when it runs again. `null` for a visitor. */
  readonly run: string | null;
  /** What the member of staff may do whose button started this. `null` if there is none. */
  readonly pressedBy: CallMessage["pressedBy"];
}

/** What the surroundings of a site say about every piece of its work. */
type Surroundings = Pick<
  Context,
  | "work"
  | "site"
  | "askRuntime"
  | "findSecret"
  | "workflows"
  | "workflowAttempt"
  | "onlyLooks"
  | "origin"
>;

/** For work without a visitor. Whoever starts it adds what it knows. */
export const contextOf = (surroundings: Surroundings): Context => ({
  ...surroundings,
  isOpened: false,
  page: "/",
  cameFrom: null,
  country: null,
  reads: "",
  visitor: null,
  words: { questions: {}, thanks: null },
  guestIsUsed: false,
  hasPrivateLink: false,
  hasNoScripts: false,
  posted: null,
  done: null,
  lastAccount: null,
  signingIn: null,
  waiting: null,
  heads: [],
  newCookies: [],
  run: null,
  pressedBy: null,
});

const contexts = /* @__PURE__ */ new AsyncLocalStorage<Context>();

export const runIn = <Result>(context: Context, work: () => Result) => contexts.run(context, work);

interface PageFunction {
  readonly emailProof?: string;
  readonly kind: "query" | "action" | "check";
  /** What the entries that it read say about their pages. */
  readonly heads: HeadAt[];
}
const pageFunctions = /* @__PURE__ */ new AsyncLocalStorage<PageFunction>();

/**
 * Runs the author's part of a query or an action. An action that a query calls still only reads, because
 * a link of anybody can lead to a page that asks it. So does all that a rule of the site calls.
 */
export const runAs = <Result>(
  kind: "query" | "action",
  work: () => Result,
  heads: HeadAt[] = [],
  emailProof?: string,
) => {
  const around = isInCheck() ? "check" : isInQuery() ? "query" : kind;
  return pageFunctions.run({ kind: around, heads, ...(emailProof && { emailProof }) }, work);
};
export const emailProof = () => pageFunctions.getStore()?.emailProof;
export const isInQuery = () => pageFunctions.getStore()?.kind === "query";
/** What staff wrote about an entry, and the address of the page that shows it. */
export interface HeadAt {
  readonly href: string;
  readonly seo: Seo;
}

/**
 * Hands on what staff wrote about the page of an entry that has an address, for the query that reads it.
 * `asked` is the address that it was read by, which can be another one than its `url`.
 */
export function noteHeadOf(entry: Value, asked?: string) {
  if (!(entry instanceof Object) || !("seo" in entry)) return;
  // SAFETY: The Runtime gives both to what has an address, and no field may have their names.
  const { seo, url } = entry as Value & HeadAt["seo"] & { seo: Seo; url: string };
  pageFunctions.getStore()?.heads.push({ href: asked ?? url, seo });
}
/** A rule of the site, which only looks at what somebody wants to save. */
export const runAsCheck = <Result>(work: () => Result) =>
  pageFunctions.run({ kind: "check", heads: [] }, work);
export const isInCheck = () => pageFunctions.getStore()?.kind === "check";
/** Whether a visitor has pressed something here. Whoever only opens a page has perhaps followed a link. */
export const isPressed = () =>
  pageFunctions.getStore()?.kind === "action" || (!isInQuery() && !currentContext().isOpened);

/** The address of the site, for whatever needs a whole one. */
export function originOf({ origin }: Pick<Context, "origin">) {
  if (origin === null)
    throw authorError(
      `This needs the address of the site, and no request says it here. Write it into pakshi.json, as in "address": "https://www.saanjh.example".`,
    );
  return origin;
}

/** The same work for this request, also if somebody only starts it once the request has moved on. */
export const forThisRequest = <Args extends readonly unknown[], Result>(
  work: (...args: Args) => Result,
) => AsyncLocalStorage.bind(work);

/** For the log, which can also be asked outside of a request. */
export const currentWork = () => contexts.getStore()?.work;

/** Requests at the same time each find their own. */
export function currentContext() {
  const context = contexts.getStore();
  if (!context)
    throw authorError(
      "site only works while it answers a request or runs a handler. Use it inside a query, an action, a server route or a function in src/handlers.",
    );
  return context;
}

export function workflowsOf({ workflows, pressedBy }: Context) {
  if (pressedBy?.selection !== undefined)
    throw authorError("Selecting an email audience can't start or restart a workflow.");
  if (!workflows)
    throw authorError("This Worker has no binding WORKFLOWS to Cloudflare Workflows.");
  return workflows;
}

/** The visitor, for something that a handler can't do because it has none. */
export function requireVisitor(advice: string) {
  const { visitor } = currentContext();
  if (!visitor) throw authorError(advice);
  return visitor;
}
