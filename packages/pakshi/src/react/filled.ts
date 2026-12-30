import type { Typed } from "../page/typed.ts";

/** What somebody has filled into a form before. */
export interface Filled {
  readonly typed: Typed;
  readonly files: readonly (readonly [string, File])[];
}
type Inputs = readonly (readonly [string, string | File])[];

/** FormData would omit inputs disabled while the action runs and invent a File for an empty picker. */
function draftOf(form: HTMLFormElement): Inputs {
  const draft: [string, string | File][] = [];
  for (const input of form.elements) {
    if (input instanceof HTMLSelectElement) {
      for (const option of input.selectedOptions) draft.push([input.name, option.value]);
    } else if (input instanceof HTMLTextAreaElement) {
      draft.push([input.name, input.value]);
    } else if (input instanceof HTMLInputElement && !input.name.startsWith("pakshi.")) {
      if (input.files) {
        for (const file of input.files) draft.push([input.name, file]);
      } else if (input.type === "checkbox" || input.type === "radio") {
        if (input.checked) draft.push([input.name, input.value]);
      } else if (!["submit", "reset", "button"].includes(input.type)) {
        draft.push([input.name, input.value]);
      }
    }
  }
  return draft;
}

export function watchDraft(form: HTMLFormElement) {
  let sent = draftOf(form);
  let touched = false;
  function touch() {
    touched = true;
  }
  // Refreshing the page after a submit can change the available options on its own.
  function hasEdits() {
    if (!touched) return false;
    const now = draftOf(form);
    return (
      now.length !== sent.length ||
      now.some(([name, value], i) => name !== sent[i]?.[0] || value !== sent[i]?.[1])
    );
  }
  function reset() {
    sent = draftOf(form);
    touched = false;
  }
  return { touch, hasEdits, reset };
}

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
