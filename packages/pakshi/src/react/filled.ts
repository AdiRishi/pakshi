import type { Typed } from "../page/typed.ts";

/** What somebody has filled into a form before. */
export interface Filled {
  readonly typed: Typed;
  readonly files: readonly (readonly [string, File])[];
}
type Inputs = readonly (readonly [string, string | File])[];

export function formOf(inputs: Inputs) {
  const form = new FormData();
  for (const [name, value] of inputs) form.append(name, value);
  return form;
}

export function filledWith(inputs: Inputs, hasFiles: boolean): Filled {
  const typed: { [name: string]: string[] } = {};
  const files: [string, File][] = [];
  for (const [name, value] of inputs) {
    if (name.startsWith("pakshi.")) continue;
    if (typeof value === "string") (typed[name] ??= []).push(value);
    else if (hasFiles && value.size) files.push([name, value]);
  }
  return { typed, files };
}

/** Puts files back into their inputs, which no attribute can do. */
export function putFiles(form: HTMLFormElement, files: Filled["files"]) {
  for (const [name, chosen] of Map.groupBy(files, ([input]) => input)) {
    const input = form.elements.namedItem(name);
    if (!(input instanceof HTMLInputElement)) continue;
    const all = new DataTransfer();
    for (const [, file] of chosen) all.items.add(file);
    input.files = all.files;
  }
}
