import type { Answer } from "../api.ts";

export type Question = Answer<"records.questions">["questions"][number];

/** What somebody can ask for, in the order of how often people do. */
export const kindNames = [
  "text",
  "long",
  "email",
  "phone",
  "one",
  "several",
  "boolean",
  "number",
  "date",
] as const;
type Kind = (typeof kindNames)[number];

const kinds = {
  text: { kind: "text" },
  long: { kind: "text", multiline: true },
  email: { kind: "text", format: "email" },
  phone: { kind: "text", format: "phone" },
  one: { kind: "select" },
  several: { kind: "select", many: true },
  boolean: { kind: "boolean" },
  number: { kind: "number" },
  date: { kind: "date" },
} as const;

export function kindOf({ field }: Question): Kind {
  if (field.kind === "select") return field.many ? "several" : "one";
  if (field.kind !== "text") return field.kind;
  if (field.format === "email" || field.format === "phone") return field.format;
  return field.multiline ? "long" : "text";
}

/** Keeps the words of a question when its kind changes. */
export function asKind({ id, field }: Question, kind: Kind): Question {
  const { label, help, optional } = field;
  const words = {
    label,
    ...(help !== undefined && { help }),
    ...(optional !== undefined && { optional }),
  };
  const next = kinds[kind];
  if (next.kind === "select") {
    const options = field.kind === "select" ? field.options : ([""] as const);
    return { id, field: { ...next, ...words, options } };
  }
  return { id, field: { ...next, ...words } };
}

/** The answers in a text with one in each line, each of them once. */
export function optionsIn(lines: string): [string, ...string[]] {
  const filled = lines.split("\n").flatMap((line) => line.trim() || []);
  const [first = "", ...rest] = new Set(filled);
  return [first, ...rest];
}
