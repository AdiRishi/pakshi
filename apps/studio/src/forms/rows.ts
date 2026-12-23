import {
  fileTypes,
  maxFileBytes,
  type Control,
  type FormSummary,
  type Question,
} from "@pakshi/staff";

import { inOrder, type FileType } from "./files.ts";

import { optionLabel } from "../format.ts";

/** What the site's code can handle, whatever the questions are. */
export type Contract = Pick<FormSummary, "controls" | "required" | "features" | "locales">;

/** One text in each of the site's languages. */
export type Texts = Readonly<Record<string, string>>;

export interface Choice {
  key: string;
  /** What an answer stores. */
  value: string;
  /** True once the value is live, because past answers and the site's code can depend on it. */
  fixed: boolean;
  label: Texts;
}

/** Refers to rows and choices by key, so renaming either one never breaks the condition. */
export interface Condition {
  question: string;
  equals: string | boolean;
}

export interface QuestionRow {
  kind: "question";
  /** Stays the same while the author rewrites the ID. */
  key: string;
  id: string;
  /** True until the author types an ID, so the ID can follow the label of a new question. */
  idFollowsLabel: boolean;
  /** Limits and choices of other controls stay here, so switching back restores them. */
  control: Control;
  required: boolean;
  label: Texts;
  help: Texts;
  maxLength: number | undefined;
  min: number | undefined;
  max: number | undefined;
  accept: readonly FileType[];
  maxBytes: number;
  choices: readonly Choice[];
  showWhen: Condition | undefined;
}

/** Starts a step that holds the questions below it, up to the next one. */
export interface StepRow {
  kind: "step";
  key: string;
  title: Texts;
}

export type Row = QuestionRow | StepRow;

export function languagesOf({ locales }: Pick<Contract, "locales">) {
  // A site with one language stores no locale, so any key can stand for it.
  const all = locales?.length ? locales : [""];
  return { all, original: all[0] ?? "" };
}

export function isQuestion(row: Row) {
  return row.kind === "question";
}

export function hasChoices(control: Control) {
  return control === "choice" || control === "multiChoice";
}

function distinct(base: string, taken: ReadonlySet<string>) {
  let id = base;
  for (let suffix = 2; taken.has(id); suffix++) id = `${base}${suffix}`;
  return id;
}

export function suggestId(label: string, taken: ReadonlySet<string>) {
  const words = label
    .normalize("NFD")
    .replaceAll(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .slice(0, 4);
  const camel = words
    .map((word, index) => (index ? word.charAt(0).toUpperCase() + word.slice(1) : word))
    .join("");
  return distinct(/^[a-z]/.test(camel) ? camel : `question${camel}`, taken);
}

export function blankChoice(): Choice {
  return { key: crypto.randomUUID(), value: "", fixed: false, label: {} };
}

/** Rewords a choice. Its stored value follows the text until the choice goes live. */
export function rewordChoice(
  choices: readonly Choice[],
  choice: Choice,
  text: string,
  original: string,
): Choice {
  const label = { ...choice.label, [original]: text };
  if (choice.fixed || !text.trim()) return { ...choice, label };
  const taken = new Set(
    choices.filter(({ key }) => key !== choice.key).map(({ value }) => value.trim()),
  );
  return { ...choice, label, value: distinct(text.trim(), taken) };
}

export function withControl(row: QuestionRow, control: Control): QuestionRow {
  const choices =
    hasChoices(control) && !row.choices.length ? [blankChoice(), blankChoice()] : row.choices;
  return { ...row, control, choices };
}

export function blankQuestion(control: Control, id: string): QuestionRow {
  const row: QuestionRow = {
    kind: "question",
    key: crypto.randomUUID(),
    id,
    idFollowsLabel: true,
    control,
    required: false,
    label: {},
    help: {},
    maxLength: undefined,
    min: undefined,
    max: undefined,
    accept: fileTypes,
    maxBytes: maxFileBytes,
    choices: [],
    showWhen: undefined,
  };
  return withControl(row, control);
}

export function blankStep(): StepRow {
  return { kind: "step", key: crypto.randomUUID(), title: {} };
}

/** Earlier questions with a fixed set of answers, which are the only ones a condition can use. */
export function conditionSources(rows: readonly Row[], index: number) {
  return rows
    .slice(0, index)
    .filter(isQuestion)
    .filter(
      ({ control, choices }) =>
        control === "checkbox" ||
        (control === "choice" && choices.some(({ value }) => value.trim())),
    );
}

export function endOfStep(rows: readonly Row[], start: number) {
  const next = rows.findIndex(({ kind }, index) => index > start && kind === "step");
  return next === -1 ? rows.length : next;
}

function textOf(texts: Texts, language: string) {
  return texts[language]?.trim() ?? "";
}

/** The text in one language, or in the site's first language where nobody has translated it. */
export function shownText(texts: Texts, language: string, original: string) {
  return textOf(texts, language) || textOf(texts, original);
}

/** Counts what a visitor who reads this language would see in the site's first language. */
export function untranslated(row: Row, language: string, original: string) {
  const texts =
    row.kind === "step"
      ? [row.title]
      : [
          row.label,
          row.help,
          ...(hasChoices(row.control) ? row.choices.map(({ label }) => label) : []),
        ];
  return texts.filter((text) => textOf(text, original) && !textOf(text, language)).length;
}

type Form = Contract & Pick<FormSummary, "questions">;

function liveValues(live: readonly Question[], id: string) {
  const question = live.find((item) => item.id === id);
  return new Set(question && "options" in question ? question.options : []);
}

function readTexts(question: Question, field: "label" | "help" | "step", original: string) {
  const translated = Object.entries(question.translations ?? {}).map(([locale, translation]) => [
    locale,
    translation[field] ?? "",
  ]);
  return Object.fromEntries([...translated, [original, question[field] ?? ""]]);
}

function readChoices(question: Question, form: Form, original: string): Choice[] {
  if (question.control !== "choice" && question.control !== "multiChoice") return [];
  const live = liveValues(form.questions, question.id);
  return question.options.map((value) => {
    const translated = Object.entries(question.translations ?? {}).map(([locale, translation]) => [
      locale,
      optionLabel(translation.optionLabels, value, ""),
    ]);
    return {
      key: crypto.randomUUID(),
      value,
      fixed: live.has(value),
      label: Object.fromEntries([
        ...translated,
        [original, optionLabel(question.optionLabels, value)],
      ]),
    };
  });
}

export function toRows(questions: readonly Question[], form: Form): Row[] {
  const { original } = languagesOf(form);
  const read = questions.map((question) => ({
    question,
    row: {
      kind: "question",
      key: crypto.randomUUID(),
      id: question.id,
      idFollowsLabel: false,
      control: question.control,
      required: question.required === true,
      label: readTexts(question, "label", original),
      help: readTexts(question, "help", original),
      maxLength: "maxLength" in question ? question.maxLength : undefined,
      min: "min" in question ? question.min : undefined,
      max: "max" in question ? question.max : undefined,
      accept: "accept" in question ? question.accept : fileTypes,
      maxBytes: "maxBytes" in question ? question.maxBytes : maxFileBytes,
      choices: readChoices(question, form, original),
      showWhen: undefined,
    } satisfies QuestionRow,
  }));
  return read.flatMap(({ question, row }): Row[] => {
    const { step, showWhen } = question;
    const parent = read.find(({ row: { id } }) => id === showWhen?.question)?.row;
    const answer = parent?.choices.find(({ value }) => value === showWhen?.equals);
    const linked: QuestionRow = {
      ...row,
      // A stored condition can point at something that no longer exists. It keeps what was stored.
      showWhen: showWhen && {
        question: parent?.key ?? showWhen.question,
        equals: answer?.key ?? showWhen.equals,
      },
    };
    return step === undefined
      ? [linked]
      : [{ ...blankStep(), title: readTexts(question, "step", original) }, linked];
  });
}

export function toQuestions(rows: readonly Row[], contract: Contract): Question[] {
  let step: Texts | undefined;
  return rows.flatMap((row) => {
    if (row.kind === "step") {
      step = row.title;
      return [];
    }
    const question = writeQuestion(row, step, rows, contract);
    step = undefined;
    return [question];
  });
}

type Translation = NonNullable<Question["translations"]>[string];

function writeQuestion(
  row: QuestionRow,
  step: Texts | undefined,
  rows: readonly Row[],
  contract: Contract,
): Question {
  const { all, original } = languagesOf(contract);
  const label = textOf(row.label, original);
  const help = textOf(row.help, original);
  const title = step && textOf(step, original);
  const choices = hasChoices(row.control) ? row.choices : [];

  const translations: Record<string, Translation> = {};
  for (const locale of all.filter((name) => name !== original)) {
    const translation: Translation = {};
    const translatedLabel = textOf(row.label, locale);
    const translatedHelp = textOf(row.help, locale);
    const translatedStep = title && step && textOf(step, locale);
    const optionLabels = writeLabels(choices, (choice) => textOf(choice.label, locale));
    if (translatedLabel) translation.label = translatedLabel;
    if (translatedHelp) translation.help = translatedHelp;
    if (translatedStep) translation.step = translatedStep;
    if (optionLabels) translation.optionLabels = optionLabels;
    if (Object.keys(translation).length) translations[locale] = translation;
  }

  const shared = {
    id: row.id.trim(),
    label,
    required: row.required,
    ...(help && { help }),
    ...(title && { step: title }),
    ...(row.showWhen && { showWhen: writeCondition(row.showWhen, rows) }),
    ...(Object.keys(translations).length > 0 && { translations }),
  };
  const { control, min, max, maxLength, accept, maxBytes } = row;
  switch (control) {
    case "text":
    case "textarea":
      return { ...shared, control, ...(maxLength !== undefined && { maxLength }) };
    case "integer":
    case "number":
      return {
        ...shared,
        control,
        ...(min !== undefined && { min }),
        ...(max !== undefined && { max }),
      };
    case "file":
      return { ...shared, control, accept: inOrder(accept), maxBytes };
    case "choice":
    case "multiChoice": {
      const optionLabels = writeLabels(choices, (choice) => {
        const text = textOf(choice.label, original);
        return text === choice.value.trim() ? "" : text;
      });
      return {
        ...shared,
        control,
        options: choices.map(({ value }) => value.trim()),
        ...(optionLabels && { optionLabels }),
      };
    }
    default:
      return { ...shared, control };
  }
}

function writeLabels(choices: readonly Choice[], labelOf: (choice: Choice) => string) {
  const labels = choices.flatMap((choice) => {
    const label = labelOf(choice);
    return label ? [[choice.value.trim(), label]] : [];
  });
  return labels.length ? Object.fromEntries(labels) : undefined;
}

export function parentOf({ question }: Condition, rows: readonly Row[]) {
  return rows.filter(isQuestion).find(({ key }) => key === question);
}

function writeCondition(condition: Condition, rows: readonly Row[]) {
  const parent = parentOf(condition, rows);
  const choice = parent?.choices.find(({ key }) => key === condition.equals);
  return {
    question: parent?.id.trim() ?? condition.question,
    equals: choice?.value.trim() ?? condition.equals,
  };
}

/**
 * Fixes what a stored draft or a live form now depends on. Rows added while the request was running
 * are left alone, because the server has not seen them.
 */
export function settle(rows: readonly Row[], saved: readonly Row[], live: readonly Question[]) {
  const keys = new Set(saved.map(({ key }) => key));
  return rows.map((row): Row => {
    if (row.kind === "step" || !keys.has(row.key)) return row;
    const values = liveValues(live, row.id);
    return {
      ...row,
      idFollowsLabel: false,
      choices: row.choices.map((choice) => ({ ...choice, fixed: values.has(choice.value) })),
    };
  });
}
