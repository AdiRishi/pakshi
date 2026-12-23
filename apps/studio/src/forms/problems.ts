import type { Control } from "@pakshi/staff";

import {
  hasChoices,
  isQuestion,
  languagesOf,
  parentOf,
  type Contract,
  type QuestionRow,
  type Row,
} from "./rows.ts";

export type Problem =
  | { kind: "label" | "id" | "duplicateId" | "maxLength" | "integer" | "number" | "range" }
  | { kind: "options" | "blankOption" | "duplicateOption" | "fileTypes" }
  | { kind: "conditionLost" | "conditionLater" | "conditionNeeded" | "conditionUnsupported" }
  | { kind: "stepTitle" | "stepEmpty" | "stepUnsupported" }
  | { kind: "control" | "contract"; control: Control }
  | { kind: "server"; reason: string };

/** Problems the server's own format rejects, so not even a draft can hold them. */
const unsavable = new Set<Problem["kind"]>([
  "label",
  "id",
  "maxLength",
  "integer",
  "number",
  "blankOption",
  "conditionLost",
  "stepTitle",
  "stepEmpty",
]);

export function blocksSaving(problems: ReadonlyMap<string, readonly Problem[]>) {
  return problems.values().some((list) => list.some(({ kind }) => unsavable.has(kind)));
}

export function requiredControl({ required }: Contract, id: string) {
  return Object.hasOwn(required, id) ? required[id] : undefined;
}

export function findProblems(contract: Contract, rows: readonly Row[]) {
  const { original } = languagesOf(contract);
  const problems = new Map<string, Problem[]>();
  const uses = Map.groupBy(rows.filter(isQuestion), ({ id }) => id.trim());

  for (const [index, row] of rows.entries()) {
    const found: Problem[] = [];
    if (row.kind === "step") {
      if (!contract.features?.includes("steps")) found.push({ kind: "stepUnsupported" });
      if (!row.title[original]?.trim()) found.push({ kind: "stepTitle" });
      if (rows[index + 1]?.kind !== "question") found.push({ kind: "stepEmpty" });
      if (found.length) problems.set(row.key, found);
      continue;
    }
    const id = row.id.trim();
    if (!row.label[original]?.trim()) found.push({ kind: "label" });
    if (!id) found.push({ kind: "id" });
    else if ((uses.get(id)?.length ?? 0) > 1) found.push({ kind: "duplicateId" });

    const needed = requiredControl(contract, id);
    if (needed && (!row.required || row.control !== needed)) {
      found.push({ kind: "contract", control: needed });
    } else if (!contract.controls.includes(row.control)) {
      found.push({ kind: "control", control: row.control });
    }
    found.push(...limitProblems(row, original));
    const condition = conditionProblem(contract, rows, index, row);
    if (condition) found.push({ kind: condition });
    if (found.length) problems.set(row.key, found);
  }
  return problems;
}

export function conditionProblem(
  contract: Contract,
  rows: readonly Row[],
  index: number,
  { id, showWhen }: QuestionRow,
) {
  if (!showWhen) return;
  if (!contract.features?.includes("conditions")) return "conditionUnsupported";
  if (requiredControl(contract, id.trim())) return "conditionNeeded";
  const parent = parentOf(showWhen, rows);
  if (!parent) return "conditionLost";
  const { equals } = showWhen;
  const possible =
    parent.control === "checkbox"
      ? equals === true || equals === false
      : parent.control === "choice" && parent.choices.some(({ key }) => key === equals);
  if (!possible) return "conditionLost";
  if (rows.indexOf(parent) >= index) return "conditionLater";
}

function limitProblems(row: QuestionRow, original: string): Problem[] {
  const { control, maxLength = 1, min, max } = row;
  if (control === "text" || control === "textarea") {
    return Number.isSafeInteger(maxLength) && maxLength > 0 ? [] : [{ kind: "maxLength" }];
  }
  if (control === "integer" || control === "number") {
    const valid = control === "integer" ? Number.isSafeInteger : Number.isFinite;
    if ([min, max].some((limit) => limit !== undefined && !valid(limit))) {
      return [{ kind: control }];
    }
    return min !== undefined && max !== undefined && min > max ? [{ kind: "range" }] : [];
  }
  if (control === "file") return row.accept.length ? [] : [{ kind: "fileTypes" }];
  if (hasChoices(control)) {
    const { choices } = row;
    const labels = choices.map(({ label }) => label[original]?.trim() ?? "");
    if (!labels.length) return [{ kind: "options" }];
    if (labels.includes("")) return [{ kind: "blankOption" }];
    const values = new Set(choices.map(({ value }) => value.trim()));
    const repeated = Math.min(values.size, new Set(labels).size) < labels.length;
    return repeated ? [{ kind: "duplicateOption" }] : [];
  }
  return [];
}

/** Questions the site's code relies on that the form no longer has. */
export function missingQuestions(contract: Contract, rows: readonly Row[]) {
  const present = new Set(rows.filter(isQuestion).map(({ id }) => id.trim()));
  return Object.entries(contract.required)
    .filter(([id]) => !present.has(id))
    .map(([id, control]) => ({ id, control }));
}
