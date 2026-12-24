import type { TwoStepChoice, VisitorChange } from "./types.ts";

type Declares<Input, Output> = { input?: (input: Input) => void; output?: Output };

/** The staff operations of the Auth module, for clients that do not install the Runtime. */
export type ModuleOperations = {
  /** Answers with the number of visitors whose second factor is gone. */
  turnOffTwoStep: Declares<TwoStepChoice, { readonly visitors: number }>;
  /** `deleted` is false when no account has this address. */
  deleteVisitor: Declares<{ readonly email: string }, { readonly deleted: boolean }>;
  /** What staff did to visitors' accounts, newest first. */
  history: Declares<null, readonly VisitorChange[]>;
};
