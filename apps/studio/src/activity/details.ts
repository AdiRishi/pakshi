import type { Json, WorkflowField } from "@pakshi/staff";
import { z } from "zod/mini";

export interface Detail {
  readonly id: string;
  readonly name: string;
  readonly kind: WorkflowField["kind"];
  readonly value: string;
  /** The name comes from an earlier run, so it is shown as a label. */
  readonly known: boolean;
}

export type Details =
  | { readonly mode: "fields"; readonly rows: readonly Detail[] }
  | { readonly mode: "json"; readonly text: string };

export type DetailProblem = "name" | "duplicate" | "text" | "number" | "boolean";

export function emptyDetail(): Detail {
  return { id: crypto.randomUUID(), name: "", kind: "text", value: "", known: false };
}

export function detailsFor(fields: readonly WorkflowField[] | null | undefined): Details {
  if (!fields) return { mode: "fields", rows: [emptyDetail()] };
  return {
    mode: "fields",
    rows: fields.map((field) => ({ ...emptyDetail(), ...field, known: true })),
  };
}

function problemOf(row: Detail, rows: readonly Detail[]): DetailProblem | undefined {
  if (!row.name.trim()) return "name";
  if (rows.some((other) => other !== row && other.name.trim() === row.name.trim()))
    return "duplicate";
  if (row.kind === "number" && !Number.isFinite(Number(row.value))) return "number";
  return row.value.trim() ? undefined : row.kind;
}

function valueOf({ kind, value }: Detail): Json {
  if (kind === "number") return Number(value);
  return kind === "boolean" ? value === "yes" : value.trim();
}

const json = z.pipe(
  z.string(),
  z.transform((text, context): Json => {
    try {
      return JSON.parse(text);
    } catch {
      context.issues.push({ code: "custom", input: text });
      return null;
    }
  }),
);

export type ReadDetails =
  | { readonly status: "ready"; readonly value: Json }
  | { readonly status: "incomplete"; readonly problems: ReadonlyMap<string, DetailProblem> }
  | { readonly status: "invalidJson" };

/** Turns what a member typed into the value the workflow receives. */
export function readDetails(details: Details): ReadDetails {
  if (details.mode === "json") {
    const parsed = json.safeParse(details.text);
    return parsed.success ? { status: "ready", value: parsed.data } : { status: "invalidJson" };
  }
  const { rows } = details;
  const problems = new Map<string, DetailProblem>();
  for (const row of rows) {
    const problem = problemOf(row, rows);
    if (problem) problems.set(row.id, problem);
  }
  if (problems.size) return { status: "incomplete", problems };
  return {
    status: "ready",
    value: Object.fromEntries(rows.map((row) => [row.name.trim(), valueOf(row)])),
  };
}

const plain = z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]));

/** Lists a result that reads well as labelled lines. Nested data stays as JSON. */
export function plainResult(output: Json) {
  const { data } = plain.safeParse(output);
  const entries = data && Object.entries(data);
  return entries?.length ? entries : undefined;
}

/** Turns a name from the site's code, such as `bookingId`, into words. */
export function fieldLabel(name: string) {
  const words = name
    .replaceAll(/(\p{Ll}|\d)(\p{Lu})/gu, "$1 $2")
    .replaceAll(/[-_.:]+/g, " ")
    .trim();
  return (
    words.charAt(0).toLocaleUpperCase() +
    words
      .slice(1)
      .toLocaleLowerCase()
      .replaceAll(/\bid\b/g, "ID")
  );
}

/** Names background work after what the site calls it, and the module it belongs to. */
export function jobLabel({ module, name }: { module: string; name: string }) {
  const label = fieldLabel(name.replace(/^(?:event|schedule):/u, ""));
  return module === "site" ? label : `${fieldLabel(module)}, ${label}`;
}
