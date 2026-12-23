import type { Answers, FormDefinition, Question } from "@repo/forms-contract";
import { DateTime, Option, Predicate } from "effect";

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

function answerError(question: Question, value: Answers[string] | undefined) {
  if (question.required && (value === undefined || (Predicate.isString(value) && !value.trim()))) {
    return "This question is required.";
  }
  if (value === undefined) return;

  switch (question.control) {
    case "integer":
      if (!Predicate.isNumber(value) || !Number.isSafeInteger(value))
        return "Enter a whole number.";
      if (question.min !== undefined && value < question.min)
        return `Enter at least ${question.min}.`;
      if (question.max !== undefined && value > question.max)
        return `Enter at most ${question.max}.`;
      return;
    case "text":
      if (!Predicate.isString(value)) return "Enter text.";
      if (question.maxLength !== undefined && value.length > question.maxLength) {
        return `Enter at most ${question.maxLength} characters.`;
      }
      return;
    case "choice":
      if (!Predicate.isString(value) || !question.options.includes(value))
        return "Choose an available option.";
      return;
    case "date": {
      const date =
        Predicate.isString(value) && value.length === 10 ? DateTime.make(value) : Option.none();
      if (Option.isNone(date) || DateTime.formatIsoDateUtc(date.value) !== value) {
        return "Enter a valid date in YYYY-MM-DD format.";
      }
      return;
    }
  }
}

export function validateAnswers(questions: readonly Question[], answers: Answers) {
  const errors = new Map<string, string>();
  const remaining = new Map(Object.entries(answers));
  for (const question of questions) {
    const error = answerError(question, remaining.get(question.id));
    if (error) errors.set(question.id, error);
    remaining.delete(question.id);
  }
  for (const id of remaining.keys()) errors.set(id, "Unknown question.");
  return errors;
}
