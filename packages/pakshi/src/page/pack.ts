import { goOnParameter } from "@repo/definition/wire";
import { authorError, type Value, type ValueObject } from "@repo/module/site";

/** The names of what a page sends beside, or in place of, the inputs of a form. No field has such a name. */
export const parts = {
  /** The input of a call with files, which then stand beside it by their number. */
  input: "pakshi.input",
  /** What `<ActionForm values>` adds to what the visitor typed. */
  values: "pakshi.values",
  /** Asks what the inputs of the form are, and does nothing. */
  describe: "pakshi.describe",
  /** Asks whether what waited for a sign-in goes on. It says for whom. */
  comeBack: "pakshi.come-back",
} as const;

/**
 * For whom what waits goes on by itself. It is either the mark of an account, or one of these: nobody had
 * signed in here before, somebody has to look at it first, or it has waited too long.
 */
export const goesOnFor = { anybody: "anybody", nobody: "nobody", tooLate: "too late" } as const;

/** Where a form without JavaScript says which action it is for, in the address of its own page. */
export const actionParameter = "pakshi-action";

/** Keep the page's own parameters when returning without a pending submission. */
export function formPage(address: string) {
  const { pathname, searchParams, hash } = new URL(address, "https://site");
  searchParams.delete(actionParameter);
  searchParams.delete(goOnParameter);
  return pathname + (searchParams.size ? `?${searchParams}` : "") + hash;
}

/** TanStack Start sends plain values by itself, and files only in a form. */
export function pack(input: ValueObject): ValueObject | FormData {
  const { text, files } = write(input);
  if (!files.length) return input;
  const form = new FormData();
  form.set(parts.input, text);
  for (const [place, file] of files.entries()) form.set(String(place), file);
  return form;
}

function write(input: ValueObject) {
  const files: File[] = [];
  const text = JSON.stringify(input, function replace(name) {
    // `JSON.stringify` has already made a text of a date in its second argument.
    const value: Value = this[name];
    if (value instanceof File) return { $file: files.push(value) - 1 };
    return value instanceof Date ? { $date: value.toISOString() } : value;
  });
  return { text, files };
}

/** Values for an input that nobody sees. */
export function hiddenText(values: ValueObject) {
  const { text, files } = write(values);
  if (files.length) throw authorError("values can't have a file. Send it with useAction.");
  return text;
}

/** Reads what `pack` or `hiddenText` wrote. What isn't JSON came from somebody who made it up. */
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
