import { projectForm, type Answers, type Question } from "@pakshi/staff";

import { fileProblem } from "./files.ts";

export type Files = Readonly<Record<string, File>>;

/** Applies the site's own rules. A box the visitor can see and hasn't ticked already answers no. */
export function runForm(
  questions: readonly Question[],
  answers: Answers,
  locale?: string,
  files: Files = {},
) {
  const given: Answers = Object.assign(Object.create(null), answers);
  for (const { id, control } of questions) {
    if (control === "checkbox") given[id] ??= false;
    if (control !== "file") continue;
    const file = Object.hasOwn(files, id) ? files[id] : undefined;
    if (file) given[id] = file.name;
    else delete given[id];
  }
  const projection = projectForm(questions, given, locale);
  const { steps } = projection;
  const errors = new Map(Object.entries(projection.errors));
  for (const question of steps.flatMap((step) => step.questions)) {
    const file = Object.hasOwn(files, question.id) ? files[question.id] : undefined;
    const problem = question.control === "file" && file && fileProblem(question, file);
    if (problem) errors.set(question.id, problem);
  }
  return { steps, errors: Object.fromEntries(errors) };
}
