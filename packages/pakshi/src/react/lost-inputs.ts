import type { InputsOfForm } from "@repo/definition";

const said = new Set<string>();
const all = new Intl.ListFormat("en", { type: "conjunction" });
/** `home.city` is a part of `home`. */
const fieldOf = (input: string) => input.split(".")[0] ?? "";

/** Says in development which inputs of a form nobody gets, because no field has their name. */
export function sayLostInputs(form: HTMLFormElement | null, name: string, inputs: InputsOfForm) {
  if (process.env.NODE_ENV === "production" || !form) return;
  const fields = new Set(Object.keys(inputs).map(fieldOf));
  for (const input of form.querySelectorAll("input, select, textarea")) {
    const lost = input.getAttribute("name") ?? "";
    const field = fieldOf(lost);
    // The questions of staff have such a name, and so has what the form adds itself.
    if (["", "answers", "pakshi"].includes(field) || fields.has(field)) continue;
    const sentence = `${name} on ${location.pathname} has an input called "${lost}" and no such field, so nobody gets what is typed there. Its fields are ${all.format(fields)}.`;
    if (said.has(sentence)) continue;
    said.add(sentence);
    console.warn(sentence);
  }
}
