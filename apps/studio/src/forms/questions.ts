import type { Control, FormSummary, Question } from "@pakshi/staff";

/** A question being edited. The key stays the same while the author rewrites the ID. */
export interface EditableQuestion {
  key: string;
  question: Question;
  /** True until the author types an ID, so the ID can follow the label of a new question. */
  idFollowsLabel: boolean;
}

export type Problem =
  | { kind: "label" | "id" | "duplicateId" | "maxLength" | "integer" | "range" }
  | { kind: "options" | "blankOption" | "duplicateOption" }
  | { kind: "control" | "contract"; control: Control }
  | { kind: "server"; reason: string };

export type Detail =
  | { kind: "label"; from: string }
  | { kind: "control"; from: Control; to: Control }
  | { kind: "nowRequired" | "nowOptional" }
  | { kind: "limits" | "options"; from: Question; to: Question };

export type Change =
  | { kind: "added" | "removed"; id: string; label: string }
  | { kind: "edited"; id: string; label: string; details: Detail[] }
  | { kind: "reordered" };

export function editable(questions: readonly Question[]): EditableQuestion[] {
  return questions.map((question) => ({
    key: crypto.randomUUID(),
    question,
    idFollowsLabel: false,
  }));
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
  const base = /^[a-z]/.test(camel) ? camel : `question${camel}`;
  let id = base;
  for (let suffix = 2; taken.has(id); suffix++) id = `${base}${suffix}`;
  return id;
}

export function blankQuestion(control: Control, id: string): Question {
  return withControl({ id, label: "", required: false, control: "date" }, control);
}

export function withControl(question: Question, control: Control): Question {
  if (question.control === control) return question;
  const { id, label, required = false } = question;
  if (control === "choice") return { id, label, required, control, options: ["", ""] };
  return { id, label, required, control };
}

function limits(question: Question) {
  switch (question.control) {
    case "text":
      return [question.maxLength ?? null];
    case "integer":
      return [question.min ?? null, question.max ?? null];
    case "choice":
      return question.options;
    case "date":
      return [];
  }
}

function fingerprint(question: Question) {
  const { id, label, control, required = false } = question;
  return JSON.stringify([id, label, control, required, limits(question)]);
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

function detailsOf(from: Question, to: Question) {
  const details: Detail[] = [];
  if (from.label !== to.label) details.push({ kind: "label", from: from.label });
  if (Boolean(from.required) !== Boolean(to.required)) {
    details.push({ kind: to.required ? "nowRequired" : "nowOptional" });
  }
  if (from.control !== to.control) {
    details.push({ kind: "control", from: from.control, to: to.control });
  } else if (JSON.stringify(limits(from)) !== JSON.stringify(limits(to))) {
    details.push({ kind: to.control === "choice" ? "options" : "limits", from, to });
  }
  return details;
}

export function changesBetween(before: readonly Question[], after: readonly Question[]) {
  const changes: Change[] = [];
  const earlier = new Map(before.map((question) => [question.id, question]));
  const later = new Map(after.map((question) => [question.id, question]));
  for (const question of after) {
    const previous = earlier.get(question.id);
    const { id, label } = question;
    if (!previous) {
      changes.push({ kind: "added", id, label });
      continue;
    }
    const details = detailsOf(previous, question);
    if (details.length) changes.push({ kind: "edited", id, label, details });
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

type Contract = Pick<FormSummary, "controls" | "required">;

/** Problems the server's own format rejects, so not even a draft can hold them. */
const unsavable = new Set<Problem["kind"]>(["label", "id", "maxLength", "integer", "blankOption"]);

export function findProblems(contract: Contract, items: readonly EditableQuestion[]) {
  const problems = new Map<string, Problem[]>();
  const uses = Map.groupBy(items, ({ question }) => question.id.trim());

  for (const { key, question } of items) {
    const found: Problem[] = [];
    const id = question.id.trim();
    if (!question.label.trim()) found.push({ kind: "label" });
    if (!id) found.push({ kind: "id" });
    else if ((uses.get(id)?.length ?? 0) > 1) found.push({ kind: "duplicateId" });

    const needed = requiredControl(contract, id);
    if (needed && (!question.required || question.control !== needed)) {
      found.push({ kind: "contract", control: needed });
    } else if (!contract.controls.includes(question.control)) {
      found.push({ kind: "control", control: question.control });
    }
    found.push(...limitProblems(question));
    if (found.length) problems.set(key, found);
  }
  return problems;
}

function limitProblems(question: Question): Problem[] {
  switch (question.control) {
    case "text": {
      const { maxLength = 1 } = question;
      return Number.isSafeInteger(maxLength) && maxLength > 0 ? [] : [{ kind: "maxLength" }];
    }
    case "integer": {
      const { min = 0, max = 0 } = question;
      if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max)) return [{ kind: "integer" }];
      const bounded = question.min !== undefined && question.max !== undefined;
      return bounded && min > max ? [{ kind: "range" }] : [];
    }
    case "choice": {
      const options = question.options.map((option) => option.trim());
      if (!options.length) return [{ kind: "options" }];
      if (options.includes("")) return [{ kind: "blankOption" }];
      return new Set(options).size < options.length ? [{ kind: "duplicateOption" }] : [];
    }
    case "date":
      return [];
  }
}

export function blocksSaving(problems: ReadonlyMap<string, readonly Problem[]>) {
  return problems.values().some((list) => list.some(({ kind }) => unsavable.has(kind)));
}

/** Questions the site's code relies on that the form no longer has. */
export function missingQuestions(contract: Contract, items: readonly EditableQuestion[]) {
  const present = new Set(items.map(({ question }) => question.id.trim()));
  return Object.entries(contract.required)
    .filter(([id]) => !present.has(id))
    .map(([id, control]) => ({ id, control }));
}

export function requiredControl({ required }: Contract, id: string) {
  return Object.hasOwn(required, id) ? required[id] : undefined;
}

export function trimQuestions(questions: readonly Question[]): Question[] {
  return questions.map((question) => {
    const trimmed = { ...question, id: question.id.trim(), label: question.label.trim() };
    return trimmed.control === "choice"
      ? { ...trimmed, options: trimmed.options.map((option) => option.trim()) }
      : trimmed;
  });
}
