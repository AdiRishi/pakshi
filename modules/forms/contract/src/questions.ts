import type { FormDefinition, Question } from "./index.ts";

export function initialQuestions(definition: FormDefinition) {
  return definition.initialQuestions.map((question) =>
    question.required === undefined && Object.hasOwn(definition.required, question.id)
      ? { ...question, required: true }
      : question,
  );
}

export function validateQuestions(definition: FormDefinition, questions: readonly Question[]) {
  const errors = new Map<string, string>();
  const byId = new Map<string, Question>();
  for (const question of questions) {
    const { id, control } = question;
    if (!id.trim() || !question.label.trim()) errors.set(id, "Provide a question ID and label.");
    if (byId.has(id)) errors.set(id, "Question IDs must be unique.");
    byId.set(id, question);
    if (!definition.controls.includes(control)) {
      errors.set(id, `The site does not support ${control} questions.`);
    }
    if (control === "choice") {
      const { options } = question;
      if (
        !options.length ||
        options.some((item) => !item.trim()) ||
        new Set(options).size !== options.length
      ) {
        errors.set(id, "Provide distinct, nonempty choices.");
      }
    }
    if (
      control === "integer" &&
      question.min !== undefined &&
      question.max !== undefined &&
      question.min > question.max
    ) {
      errors.set(id, "The minimum exceeds the maximum.");
    }
  }
  for (const [id, control] of Object.entries(definition.required)) {
    const question = byId.get(id);
    if (!question?.required || question.control !== control) {
      errors.set(id, `The site requires a ${control} answer.`);
    }
  }
  return errors;
}
