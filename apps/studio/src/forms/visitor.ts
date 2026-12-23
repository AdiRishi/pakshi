import { projectForm, type Answers, type Question } from "@pakshi/staff";

/** Applies the site's own rules. A box the visitor can see and hasn't ticked already answers no. */
export function runForm(questions: readonly Question[], answers: Answers, locale?: string) {
  const unticked = questions
    .filter(({ control }) => control === "checkbox")
    .map(({ id }) => [id, false]);
  return projectForm(questions, { ...Object.fromEntries(unticked), ...answers }, locale);
}
