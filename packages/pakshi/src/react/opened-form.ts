import type { InputsOfForm } from "@repo/definition";

import type { Sent } from "../page/action.ts";
import type { ActionDescription } from "../page/call.ts";
import type { Typed } from "../page/typed.ts";
import type { Question } from "./questions.ts";

/** What the form of an action knows when it opens. */
export interface OpenedForm extends ActionDescription {
  /** Why it was refused, if a browser without JavaScript has just sent it. */
  readonly posted: { readonly typed: Typed; readonly answer: Sent["answer"] } | null;
  /** Whether such a browser sent it before this page, and it worked. */
  readonly isDone: boolean;
}

/** What the form of a collection knows when it opens. */
export interface SentForm {
  readonly turnstile?: boolean;
  readonly scriptsRequired?: string;
  readonly inputs: InputsOfForm;
  readonly questions: readonly Question[];
}
