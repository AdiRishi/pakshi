import type { FormDefinition, Question } from "@repo/forms-contract/site";

const MiB = 1024 * 1024;
export const maxFileBytes = 8 * MiB;
export const guestUploadLimit = { count: 8, bytes: 24 * MiB } as const;
export const fileTypes = ["application/pdf", "image/jpeg", "image/png", "image/webp"] as const;

type Requirements = Pick<FormDefinition, "controls" | "required" | "features" | "locales">;

export function initialQuestions(definition: FormDefinition): readonly Question[] {
  return definition.initialQuestions.map((question) =>
    question.required === undefined && Object.hasOwn(definition.required, question.id)
      ? { ...question, required: true }
      : question,
  );
}

function validLocales(locales: readonly string[]) {
  try {
    return locales.length > 0 && Intl.getCanonicalLocales([...locales]).length === locales.length;
  } catch {
    return false;
  }
}

function validLabels(question: Question, labels: Readonly<Record<string, string>>) {
  if (question.control !== "choice" && question.control !== "multiChoice") return false;
  const options = new Set(question.options);
  return Object.entries(labels).every(([value, label]) => options.has(value) && label.trim());
}

function questionError(
  { controls, features, locales }: Requirements,
  question: Question,
  earlier: ReadonlyMap<string, Question>,
) {
  const { id, control, showWhen, step } = question;
  if (!id.trim() || !question.label.trim()) return "Provide a question ID and label.";
  if (earlier.has(id)) return "Question IDs must be unique.";
  if (!controls.includes(control)) return `The site does not support ${control} questions.`;
  if (step !== undefined) {
    if (!features?.includes("steps")) return "The site does not support steps.";
    if (!step.trim()) return "Provide a step title.";
  }
  if (showWhen) {
    if (!features?.includes("conditions")) return "The site does not support conditions.";
    const source = earlier.get(showWhen.question);
    if (source?.control === "checkbox") {
      if (showWhen.equals !== true && showWhen.equals !== false) return "Choose a checkbox state.";
    } else if (source?.control === "choice") {
      if (!source.options.some((value) => value === showWhen.equals))
        return "Choose an available option.";
    } else {
      return "Base the condition on an earlier choice or checkbox.";
    }
  }
  if (control === "file") {
    const { accept, maxBytes } = question;
    if (
      !accept.length ||
      new Set(accept).size !== accept.length ||
      !accept.every((type) => fileTypes.includes(type))
    ) {
      return "Choose one or more distinct supported file types.";
    }
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > maxFileBytes) {
      return `Set a file size limit between 1 byte and ${maxFileBytes / MiB} MiB.`;
    }
  }
  if (control === "choice" || control === "multiChoice") {
    const { options, optionLabels } = question;
    if (
      !options.length ||
      options.some((item) => !item.trim()) ||
      new Set(options).size !== options.length
    ) {
      return "Provide distinct, nonempty choices.";
    }
    if (optionLabels && !validLabels(question, optionLabels)) {
      return "Provide nonempty labels for available choices only.";
    }
  }
  if (
    (control === "integer" || control === "number") &&
    question.min !== undefined &&
    question.max !== undefined &&
    question.min > question.max
  ) {
    return "The minimum exceeds the maximum.";
  }
  for (const [locale, translation] of Object.entries(question.translations ?? {})) {
    if (!locales?.includes(locale)) return `The site does not support the ${locale} locale.`;
    if (translation.label !== undefined && !translation.label.trim())
      return `Provide a label for ${locale}.`;
    if (translation.step !== undefined && (!step || !translation.step.trim())) {
      return `Translate an existing step title for ${locale}.`;
    }
    if (translation.optionLabels && !validLabels(question, translation.optionLabels)) {
      return `Provide nonempty labels for available choices only in ${locale}.`;
    }
  }
}

export function validateQuestions(definition: Requirements, questions: readonly Question[]) {
  const errors = new Map<string, string>();
  if (definition.locales && !validLocales(definition.locales)) {
    errors.set("locales", "Provide distinct, valid form locales.");
  }
  const byId = new Map<string, Question>();
  let fileCount = 0;
  let fileBytes = 0;
  for (const question of questions) {
    const error = questionError(definition, question, byId);
    byId.set(question.id, question);
    if (error) {
      errors.set(question.id, error);
    } else if (question.control === "file") {
      fileCount++;
      fileBytes += question.maxBytes;
      if (fileCount > guestUploadLimit.count) {
        errors.set(
          question.id,
          `Remove file questions until the form has at most ${guestUploadLimit.count}, including optional and conditional questions.`,
        );
      } else if (fileBytes > guestUploadLimit.bytes) {
        errors.set(
          question.id,
          `Lower the file size limits to a combined maximum of ${guestUploadLimit.bytes / MiB} MiB, including optional and conditional questions.`,
        );
      }
    }
  }
  for (const [id, control] of Object.entries(definition.required)) {
    const question = byId.get(id);
    if (!question?.required || question.control !== control || question.showWhen) {
      errors.set(id, `The site requires a ${control} answer on every submission.`);
    }
  }
  return errors;
}
