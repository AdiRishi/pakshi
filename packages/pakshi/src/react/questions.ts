import type { FieldDefinition } from "@repo/definition";

/** A question that staff added to a form in Studio. */
export interface Question {
  readonly id: string;
  readonly field: FieldDefinition;
}

/** Where a form goes. The Runtime answers there, also with the form's questions. */
export const formPath = (form: string) => `/pakshi/forms/${encodeURIComponent(form)}`;

/** Without JavaScript, the Runtime sends the visitor back to the page with `?sent=<form>`. */
export const saysSent = (search: string, form: string) =>
  new URLSearchParams(search).get("sent") === form;
