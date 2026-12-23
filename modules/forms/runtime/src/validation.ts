import type { Answers, Question } from "@repo/forms-contract";
import { DateTime, Option, Predicate } from "effect";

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
