export interface CountryFields {
  /** The select with the country. */
  readonly country: string;
  /** A checkbox that shows the parts. */
  readonly choice?: string;
  readonly button: string;
  /** What the button says to the server. */
  readonly looks: string;
  readonly parts: readonly string[];
  /** What means something else in another country. */
  readonly region: string;
  readonly postcode: string;
  /** How the names of its registrations begin. */
  readonly numbers?: string;
}

/**
 * Brings the parts of the chosen country from the server, and leaves the rest of the page alone. What
 * somebody typed stays, except for what means something else there, such as the state.
 */
function follow(groups: readonly CountryFields[]) {
  const form = document.querySelector<HTMLInputElement>('[name="seen"]')?.form;
  if (!form) return;
  const typed = new Map<string, string>();
  const last = new Map<CountryFields, AbortController>();
  /** Those whose parts belong to another country than the chosen one. */
  const waiting = new Set<CountryFields>();
  const buttons = new Map(groups.map((group) => [group, document.getElementById(group.button)]));
  for (const button of buttons.values()) button?.remove();
  const settle = (group: CountryFields) => {
    waiting.delete(group);
    if (!waiting.size) form.removeAttribute("aria-busy");
    form.dispatchEvent(new Event("change"));
  };
  const remember = () => {
    for (const [name, value] of new FormData(form))
      if (typeof value === "string") typed.set(name, value);
  };
  const refresh = async (group: CountryFields, signal: AbortSignal) => {
    remember();
    // A browser that fills in a saved address goes on below right after this, so it can't wait.
    for (const name of [group.region, group.postcode]) {
      typed.delete(name);
      const field = form.elements.namedItem(name);
      if (field instanceof HTMLInputElement || field instanceof HTMLSelectElement) field.value = "";
    }
    const body = new FormData(form);
    body.set("looks", group.looks);
    const answer = await fetch(form.action, { method: "POST", body, signal });
    const page = new DOMParser().parseFromString(await answer.text(), "text/html");
    signal.throwIfAborted();
    page.getElementById(group.button)?.remove();
    const next = group.parts.map((id) => {
      const part = page.getElementById(id);
      if (!part) throw new Error("This order is over.");
      return part;
    });
    remember();
    // An old country has other states, also those that a browser has just filled in.
    typed.delete(group.region);
    for (const name of typed.keys())
      if (group.numbers && name.startsWith(group.numbers)) typed.delete(name);
    const focused = document.activeElement;
    const name = focused?.getAttribute("name");
    const isInside = group.parts.some((id) => document.getElementById(id)?.contains(focused));
    document.getElementById("mistakes")?.remove();
    for (const part of next) {
      const old = document.getElementById(part.id)!;
      part.hidden = old.hidden;
      old.replaceWith(part);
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
  form.addEventListener("submit", (event) => {
    if (event.submitter?.getAttribute("name") === "looks") return;
    if (form.hasAttribute("aria-busy")) {
      event.preventDefault();
      document.querySelector<HTMLButtonElement>('[name="looks"]')?.focus();
      return;
    }
  });
  form.addEventListener("change", ({ target }) => {
    if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) return;
    const group = groups.find(({ country, choice }) => [country, choice].includes(target.name));
    if (!group) return;
    const button = buttons.get(group);
    if (target instanceof HTMLInputElement) {
      const parts = group.parts.map((id) => document.getElementById(id)!);
      for (const part of parts) part.hidden = !target.checked;
      if (!target.checked) {
        settle(group);
        return;
      }
      if (parts.some((part) => part.querySelector("select"))) return;
    }
    last.get(group)?.abort();
    button?.remove();
    waiting.add(group);
    form.setAttribute("aria-busy", "true");
    const controller = new AbortController();
    last.set(group, controller);
    refresh(group, controller.signal)
      .then(() => settle(group))
      .catch(() => {
        if (!controller.signal.aborted && button)
          target.closest(".field")?.insertAdjacentElement("beforeend", button);
      });
  });
}

export const followCountry = (...groups: readonly CountryFields[]) =>
  `(${follow.toString()})(${JSON.stringify(groups)});`;
