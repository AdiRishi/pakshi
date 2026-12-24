import type { TwoStepChoice, VisitorChange, VisitorChoice } from "./types.ts";

type Declares<Input, Output> = { input?: (input: Input) => void; output?: Output };

/** The staff operations of the Auth module, for clients that do not install the Runtime. */
export type ModuleOperations = {
  /** Answers with the number of visitors whose second factor is gone. */
  turnOffTwoStep: Declares<TwoStepChoice, { readonly visitors: number }>;
  /** `deleted` is false when there is no such account. */
  deleteVisitor: Declares<VisitorChoice, { readonly deleted: boolean }>;
  /** Changes to visitors' accounts, newest first. Pass the last one's ID to read on. */
  history: Declares<{ readonly before?: number }, readonly VisitorChange[]>;
};
