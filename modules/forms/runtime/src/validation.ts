import type { Answers, Question } from "@repo/forms-contract";
import { projectForm } from "@repo/forms-contract/projection";

export function validateAnswers(questions: readonly Question[], answers: Answers) {
  const projection = projectForm(questions, answers);
  const errors = new Map(Object.entries(projection.errors));
  const known = new Set(questions.map((question) => question.id));
  for (const id of Object.keys(answers)) {
    if (!Object.hasOwn(projection.answers, id))
      errors.set(id, known.has(id) ? "hidden" : "unknown");
  }
  return errors;
}
