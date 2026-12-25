import { AsyncLocalStorage } from "node:async_hooks";

import type { CallMessage } from "@repo/definition";

import type { QuestionsByForm } from "../worker/questions.ts";

export type Visitor = NonNullable<CallMessage["visitor"]>;

/** What belongs to one request, or to one run of a handler. */
export interface Context {
  /** Sends a request to the Runtime Worker. */
  readonly askRuntime: (request: Request) => Promise<Response>;
  /** Looks up a secret of the site among the Worker's bindings. */
  readonly findSecret: (name: string) => string | undefined;
  /** The site's own address, such as `https://saanjh.example`. */
  readonly origin: string;
  /** The page that the visitor is on, to come back to it. */
  readonly page: string;
  /** `null` in a handler. */
  readonly visitor: Visitor | null;
  /** What staff ask in the forms of the site. */
  readonly questions: QuestionsByForm;
  /** Whether the Runtime kept something under the ID of a visitor who isn't signed in. */
  guestIsUsed: boolean;
  /** Names one event or job, and stays the same when it runs again. `null` for a visitor. */
  readonly run: string | null;
}

const contexts = /* @__PURE__ */ new AsyncLocalStorage<Context>();

export const runIn = <Result>(context: Context, work: () => Result) => contexts.run(context, work);

/** Requests at the same time each find their own. */
export function currentContext() {
  const context = contexts.getStore();
  if (!context)
    throw new Error(
      "site only works while it answers a request or runs a handler. Use it inside a server function, a server route or a function in src/handlers.",
    );
  return context;
}

/** The visitor, for something that a handler can't do because it has none. */
export function requireVisitor(advice: string) {
  const { visitor } = currentContext();
  if (!visitor) throw new Error(advice);
  return visitor;
}
