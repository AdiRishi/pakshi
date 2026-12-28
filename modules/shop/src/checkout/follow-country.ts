/** The parts of the page that another country can change, by their ID. */
export const ofCountry = {
  sums: "country-sums",
  changes: "country-changes",
  payment: "country-payment",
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
function follow(parts: readonly string[], showFields: string) {
  const country = document.getElementById("field-country");
  if (!(country instanceof HTMLSelectElement)) return;
  const form = country.form!;
  const button = document.getElementById(showFields)!;
  const typed = new Map<string, string>();
  let last: AbortController | undefined;
  button.remove();
  const remember = () => {
    for (const [name, value] of new FormData(form))
      if (typeof value === "string") typed.set(name, value);
  };
  const refresh = async (signal: AbortSignal) => {
    remember();
    // A browser that fills in a saved address goes on below right after this, so it can't wait.
    for (const name of ["region", "postcode"]) {
      typed.delete(name);
      const field = form.elements.namedItem(name);
      if (field instanceof HTMLInputElement || field instanceof HTMLSelectElement) field.value = "";
    }
    const body = new FormData(form);
    body.set("looks", "yes");
    const answer = await fetch(form.action, { method: "POST", body, signal });
    const page = new DOMParser().parseFromString(await answer.text(), "text/html");
    signal.throwIfAborted();
    const next = parts.map((id) => {
      const part = page.getElementById(id);
      if (!part) throw new Error("This order is over.");
      return part;
    });
    remember();
    // An old country has other states, also those that a browser has just filled in.
    typed.delete("region");
    const focused = document.activeElement;
    const name = focused?.getAttribute("name");
    const isInside = parts.some((id) => document.getElementById(id)?.contains(focused));
    document.getElementById("mistakes")?.remove();
    for (const part of next) {
      document.getElementById(part.id)!.replaceWith(part);
      for (const field of part.querySelectorAll("input, select")) {
        if (!(field instanceof HTMLInputElement || field instanceof HTMLSelectElement)) continue;
        const value = typed.get(field.name);
        if (field.type === "hidden" || field.type === "checkbox" || value === undefined) continue;
        if (field instanceof HTMLInputElement && field.type === "radio")
          field.checked ||= field.value === value;
        else field.value = value;
      }
    }
    const field = name && isInside && form.elements.namedItem(name);
    if (field instanceof HTMLElement) field.focus();
  };
  country.addEventListener("change", () => {
    last?.abort();
    button.remove();
    form.setAttribute("aria-busy", "true");
    const { signal } = (last = new AbortController());
    refresh(signal)
      .then(() => {
        form.removeAttribute("aria-busy");
        form.dispatchEvent(new Event("change"));
      })
      .catch(() => {
        if (!signal.aborted) country.insertAdjacentElement("afterend", button);
      });
  });
}

export const followCountry = `(${follow.toString()})(${JSON.stringify(Object.values(ofCountry))}, ${JSON.stringify(showFields)});`;
