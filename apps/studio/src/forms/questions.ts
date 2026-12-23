import type { Control, Question } from "@pakshi/staff";

import { optionLabel } from "../format.ts";
import { inOrder } from "./files.ts";

/** The answer that makes a question appear, in the words visitors read. */
export interface ShownWhen {
  question: string;
  answer: string | boolean;
}

type TextKind = "label" | "help" | "step" | "choices";

export type Detail =
  | { kind: TextKind; locale?: string; from: string; to: string }
  | { kind: "control"; from: Control | undefined; to: Control }
  | { kind: "limits"; from: Question | undefined; to: Question }
  | { kind: "condition"; from: ShownWhen | undefined; to: ShownWhen | undefined }
  | { kind: "nowRequired" | "nowOptional" | "values" };

export type Change =
  | { kind: "added" | "edited"; id: string; label: string; details: Detail[] }
  | { kind: "removed"; id: string; label: string }
  | { kind: "reordered" };

function limits(question: Question) {
  switch (question.control) {
    case "text":
    case "textarea":
      return [question.maxLength ?? null];
    case "integer":
    case "number":
      return [question.min ?? null, question.max ?? null];
    case "file":
      return [...inOrder(question.accept), question.maxBytes];
    default:
      return [];
  }
}

function options(question: Question) {
  return "options" in question ? question.options : [];
}

function choiceLabels(question: Question, locale?: string) {
  const labels =
    locale === undefined
      ? "optionLabels" in question
        ? question.optionLabels
        : undefined
      : question.translations?.[locale]?.optionLabels;
  return options(question).map((value) => optionLabel(labels, value, locale ? "" : value));
}

function fingerprint(question: Question) {
  const { id, label, control, required = false, help = "", step = "", showWhen } = question;
  const translations = Object.entries(question.translations ?? {})
    .map(([locale, texts]) => {
      const { label: text = "", help: note = "", step: title = "" } = texts;
      return { locale, texts: [text, note, title, ...choiceLabels(question, locale)] };
    })
    .filter(({ texts }) => texts.some(Boolean))
    .toSorted((a, b) => a.locale.localeCompare(b.locale));
  return JSON.stringify([
    [id.trim(), label.trim(), control, required, help.trim(), step.trim()],
    [limits(question), options(question), choiceLabels(question)],
    [showWhen?.question ?? null, showWhen?.equals ?? null],
    translations,
  ]);
}

export function sameQuestions(a: readonly Question[], b: readonly Question[]) {
  return (
    a.length === b.length &&
    a.every((question, index) => {
      const other = b[index];
      return other !== undefined && fingerprint(question) === fingerprint(other);
    })
  );
}

function shownWhen(question: Question | undefined, all: readonly Question[]) {
  const { showWhen } = question ?? {};
  if (!showWhen) return undefined;
  const parent = all.find(({ id }) => id === showWhen.question);
  const position = parent ? options(parent).findIndex((value) => value === showWhen.equals) : -1;
  return {
    question: parent?.label ?? showWhen.question,
    answer: (parent && choiceLabels(parent)[position]) ?? showWhen.equals,
  };
}

function detailsOf(
  from: Question | undefined,
  to: Question,
  before: readonly Question[],
  after: readonly Question[],
) {
  const details: Detail[] = [];
  function compare(kind: TextKind, old = "", next = "", locale?: string) {
    if (old !== next) details.push({ kind, from: old, to: next, ...(locale && { locale }) });
  }

  if (from) compare("label", from.label, to.label);
  if (from?.control !== to.control) {
    details.push({ kind: "control", from: from?.control, to: to.control });
  }
  compare("help", from?.help, to.help);
  if (Boolean(from?.required) !== Boolean(to.required)) {
    details.push({ kind: to.required ? "nowRequired" : "nowOptional" });
  }
  if (limits(to).join() !== (from ? limits(from) : []).join()) {
    details.push({ kind: "limits", from, to });
  }
  compare("choices", from && choiceLabels(from).join(", "), choiceLabels(to).join(", "));

  const oldCondition = from?.showWhen;
  const newCondition = to.showWhen;
  if (
    oldCondition?.question !== newCondition?.question ||
    oldCondition?.equals !== newCondition?.equals
  ) {
    details.push({ kind: "condition", from: shownWhen(from, before), to: shownWhen(to, after) });
  }
  compare("step", from?.step, to.step);

  const locales = new Set(
    [from, to].flatMap((question) => Object.keys(question?.translations ?? {})),
  );
  for (const locale of locales) {
    const old = from?.translations?.[locale];
    const next = to.translations?.[locale];
    compare("label", old?.label, next?.label, locale);
    compare("help", old?.help, next?.help, locale);
    compare(
      "choices",
      from && choiceLabels(from, locale).filter(Boolean).join(", "),
      choiceLabels(to, locale).filter(Boolean).join(", "),
      locale,
    );
    compare("step", old?.step, next?.step, locale);
  }
  // Choices can store different values under the same words, which the site's code would notice.
  if (from && !details.length && fingerprint(from) !== fingerprint(to)) {
    details.push({ kind: "values" });
  }
  return details;
}

export function changesBetween(before: readonly Question[], after: readonly Question[]) {
  const changes: Change[] = [];
  const earlier = new Map(before.map((question) => [question.id, question]));
  const later = new Set(after.map(({ id }) => id));
  for (const question of after) {
    const { id, label } = question;
    const previous = earlier.get(id);
    const details = detailsOf(previous, question, before, after);
    if (!previous) changes.push({ kind: "added", id, label, details });
    else if (details.length) changes.push({ kind: "edited", id, label, details });
  }
  for (const { id, label } of before) {
    if (!later.has(id)) changes.push({ kind: "removed", id, label });
  }
  const keptBefore = before.filter(({ id }) => later.has(id));
  const keptAfter = after.filter(({ id }) => earlier.has(id));
  if (keptBefore.some(({ id }, index) => keptAfter[index]?.id !== id)) {
    changes.push({ kind: "reordered" });
  }
  return changes;
}
