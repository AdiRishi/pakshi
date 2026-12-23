import type { Answers, Question } from "@repo/forms-contract/site";

export { fileTypes, guestUploadLimit, maxFileBytes, validateQuestions } from "./questions.ts";

export function localizeQuestion(question: Question, locale?: string): Question {
  const { translations } = question;
  const translation =
    locale && translations && Object.hasOwn(translations, locale)
      ? translations[locale]
      : undefined;
  const localized = {
    ...question,
    ...(translation?.label !== undefined && { label: translation.label }),
    ...(translation?.help !== undefined && { help: translation.help }),
    ...(question.step !== undefined &&
      translation?.step !== undefined && { step: translation.step }),
  };
  if (localized.control === "choice" || localized.control === "multiChoice") {
    return {
      ...localized,
      optionLabels: {
        ...Object.fromEntries(localized.options.map((value) => [value, value])),
        ...localized.optionLabels,
        ...translation?.optionLabels,
      },
    };
  }
  return localized;
}

// Use the HTML email syntax with at least one dot in the domain.
const emailAddress =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/u;

/* oxlint-disable anti-slop/no-runtime-typeof -- Answers are decoded before projection. Browser clients must be able to narrow their values without loading Effect. */
function answerError(question: Question, value: Answers[string] | undefined) {
  if (value === undefined) return question.required ? "required" : undefined;
  if (question.required && typeof value === "string" && !value.trim()) return "required";

  switch (question.control) {
    case "file":
      if (typeof value !== "string" || !value.trim()) return "file";
      return;
    case "text":
    case "textarea":
      if (typeof value !== "string") return "text";
      if (question.maxLength !== undefined && value.length > question.maxLength) return "maxLength";
      return;
    case "integer":
    case "number":
      if (typeof value !== "number" || !Number.isFinite(value)) return question.control;
      if (question.control === "integer" && !Number.isSafeInteger(value)) return "integer";
      if (question.min !== undefined && value < question.min) return "min";
      if (question.max !== undefined && value > question.max) return "max";
      return;
    case "email":
      if (typeof value !== "string" || !emailAddress.test(value)) {
        return "email";
      }
      return;
    case "phone":
      if (typeof value !== "string" || !/^\+?[0-9 ().-]+$/u.test(value)) return "phone";
      if (!/^[0-9]{7,15}$/u.test(value.replace(/\D/gu, ""))) return "phone";
      return;
    case "url":
      if (
        typeof value !== "string" ||
        !/^https?:\/\/[^\s/]\S*$/iu.test(value) ||
        !URL.canParse(value)
      ) {
        return "url";
      }
      return;
    case "date": {
      if (typeof value !== "string" || !/^\d{4}-\d\d-\d\d$/u.test(value)) return "date";
      const time = Date.parse(value);
      if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== value)
        return "date";
      return;
    }
    case "checkbox":
      if (typeof value !== "boolean") return "checkbox";
      if (question.required && !value) return "required";
      return;
    case "choice":
      if (typeof value !== "string" || !question.options.includes(value)) return "choice";
      return;
    case "multiChoice": {
      if (!Array.isArray(value)) return "multiChoice";
      if (question.required && !value.length) return "required";
      const options = new Set(question.options);
      if (value.some((item) => !options.delete(item))) return "multiChoice";
      return;
    }
  }
}
/* oxlint-enable anti-slop/no-runtime-typeof */

interface Projection {
  readonly steps: readonly { readonly title?: string; readonly questions: readonly Question[] }[];
  readonly answers: Answers;
  readonly errors: Readonly<Record<string, string>>;
}

export function projectForm(
  questions: readonly Question[],
  answers: Answers,
  locale?: string,
): Projection {
  const visible = new Map<string, Answers[string]>();
  const errors = new Map<string, string>();
  let group: Question[] = [];
  const steps: { title?: string; questions: Question[] }[] = [{ questions: group }];
  for (const question of questions) {
    const { id, showWhen } = question;
    const localized = localizeQuestion(question, locale);
    if (localized.step !== undefined) {
      group = [];
      steps.push({ title: localized.step, questions: group });
    }
    if (
      showWhen &&
      (errors.has(showWhen.question) || visible.get(showWhen.question) !== showWhen.equals)
    ) {
      continue;
    }
    group.push(localized);
    const answer = Object.hasOwn(answers, id) ? answers[id] : undefined;
    if (answer !== undefined) visible.set(id, answer);
    const error = answerError(question, answer);
    if (error) errors.set(id, error);
  }
  return {
    steps: steps.filter((step) => step.questions.length > 0),
    answers: Object.fromEntries(visible),
    errors: Object.fromEntries(errors),
  };
}
