import type { Value, ValueObject } from "@repo/module/site";

/** The names of what a page sends beside, or in place of, the inputs of a form. No field has such a name. */
export const parts = {
  /** The input of a call with files, which then stand beside it by their number. */
  input: "pakshi.input",
  /** What `<ActionForm values>` adds to what the visitor typed. */
  values: "pakshi.values",
} as const;

/** TanStack Start sends plain values by itself, and files only in a form. */
export function pack(input: ValueObject): ValueObject | FormData {
  const files: File[] = [];
  const text = JSON.stringify(input, function replace(name) {
    // `JSON.stringify` has already made a text of a date in its second argument.
    const value: Value = this[name];
    if (value instanceof File) return { $file: files.push(value) - 1 };
    return value instanceof Date ? { $date: value.toISOString() } : value;
  });
  if (!files.length) return input;
  const form = new FormData();
  form.set(parts.input, text);
  for (const [place, file] of files.entries()) form.set(String(place), file);
  return form;
}

/** Reads what `pack` wrote. What isn't JSON came from somebody who made it up. */
export function unpack(text: string, form: FormData): ValueObject {
  try {
    return JSON.parse(text, (_, value: Value) => {
      if (!(value instanceof Object)) return value;
      if ("$date" in value && typeof value.$date === "string") return new Date(value.$date);
      if ("$file" in value && typeof value.$file === "number") return form.get(String(value.$file));
      return value;
    });
  } catch {
    return {};
  }
}
