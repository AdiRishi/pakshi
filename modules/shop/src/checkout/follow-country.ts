/** The parts of the page that another country can change, by their ID. */
export const ofCountry = {
  sums: "country-sums",
  seen: "country-seen",
  phone: "country-phone",
  place: "country-place",
} as const;
/** The button for a browser without scripts. */
export const showFields = "show-fields";

/**
 * Brings the parts of the chosen country from the server, and leaves the rest of the page alone. What
 * somebody typed stays, except for the state and the postcode, which mean something else there.
 */
export const followCountry = `
const country = document.getElementById("field-country");
const form = country?.form;
const button = document.getElementById("${showFields}");
const parts = ${JSON.stringify(Object.values(ofCountry))};
const ofOldCountry = ["region", "postcode"];
const typed = new Map();
let last;
button?.remove();
const remember = () => {
  for (const [name, value] of new FormData(form)) typed.set(name, value);
};
async function follow() {
  remember();
  // A browser that fills in a saved address goes on below right after this, so it can't wait.
  for (const name of ofOldCountry) {
    typed.delete(name);
    const field = form.elements.namedItem(name);
    if (field) field.value = "";
  }
  last?.abort();
  const { signal } = (last = new AbortController());
  try {
    const body = new FormData(form);
    body.set("looks", "yes");
    const answer = await fetch(form.action, { method: "POST", body, signal });
    const page = new DOMParser().parseFromString(await answer.text(), "text/html");
    signal.throwIfAborted();
    const next = parts.map((id) => page.getElementById(id));
    if (next.includes(null)) throw new Error("This order is over.");
    remember();
    // An old country has other states, also those that a browser has just filled in.
    typed.delete("region");
    const { activeElement: focused } = document;
    const isInside = parts.some((id) => document.getElementById(id).contains(focused));
    document.getElementById("mistakes")?.remove();
    for (const part of next) document.getElementById(part.id).replaceWith(part);
    for (const field of form.elements) {
      if (!parts.some((id) => document.getElementById(id).contains(field))) continue;
      if (field.type === "hidden" || !typed.has(field.name)) continue;
      if (field.type === "radio") field.checked ||= field.value === typed.get(field.name);
      else field.value = typed.get(field.name);
    }
    // The total follows the delivery that is chosen now.
    form.dispatchEvent(new Event("change"));
    if (isInside && focused.name) form.elements.namedItem(focused.name)?.focus?.();
  } catch {
    // The button sends the form, and the browser says what is wrong.
    if (!signal.aborted) country.after(button);
  }
}
country?.addEventListener("change", follow);`;
