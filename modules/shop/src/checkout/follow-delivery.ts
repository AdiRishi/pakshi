/** Keep all copies of the selected offer in sync with the server's wording and mark. */
function follow() {
  const form = document.querySelector<HTMLInputElement>('[name="seen"]')?.form;
  if (!form) return;
  const desktop = matchMedia("(min-width:48rem)");
  const expand = () => {
    document.querySelector<HTMLDetailsElement>("details.summary")!.open = desktop.matches;
  };
  desktop.addEventListener("change", expand);
  expand();
  const accept = () => form.querySelector<HTMLInputElement>('[name="acceptedChanges"]');
  const showTotal = () => {
    const chosen = form.querySelector<HTMLInputElement>('[name="delivery"]:checked');
    if (!chosen) return;
    const choice = document.getElementById("cash-choice");
    const cash = choice?.querySelector<HTMLInputElement>('[value="cash"]');
    if (choice) choice.hidden = !chosen.dataset.cashSeen;
    if (cash && !choice?.querySelector('[value="online"]')) cash.checked = true;
    const prefix = chosen.dataset.cashSeen && cash?.checked ? "data-cash-" : "data-";
    const value = (key: string) => chosen.getAttribute(prefix + key)!;
    const address = document.getElementById("shipping-address");
    const pickup = chosen.hasAttribute("data-pickup");
    if (address) address.hidden = pickup;
    const phone = form.querySelector<HTMLInputElement>("[data-shipping-required]");
    if (phone) phone.required = !pickup;
    const seen = form.querySelector<HTMLInputElement>('[name="seen"]')!;
    const consent = accept();
    if (consent && seen.value !== value("seen")) consent.checked = false;
    seen.value = value("seen");
    form.querySelector<HTMLInputElement>('[name="previousTotal"]')!.value = value("total");
    form.querySelector<HTMLInputElement>('[name="previousToday"]')!.value = value("today");
    for (const part of document.querySelectorAll<HTMLElement>("[data-value]")) {
      const text = value(part.dataset.value!);
      part.textContent = text;
      if (part.parentElement?.hasAttribute("data-row")) part.parentElement.hidden = !text;
      if (part instanceof HTMLButtonElement)
        part.disabled = form.hasAttribute("aria-busy") || (!!consent && !consent.checked);
    }
  };
  form.addEventListener("submit", (event) => {
    if (event.submitter?.getAttribute("name") === "looks") return;
    if (form.hasAttribute("aria-busy")) {
      event.preventDefault();
      document.querySelector<HTMLButtonElement>('[name="looks"]')?.focus();
      return;
    }
    const consent = accept();
    if (consent && !consent.checked) {
      event.preventDefault();
      consent.focus();
    }
  });
  form.addEventListener("change", (event) => {
    if (event.target === form) expand();
    showTotal();
  });
  addEventListener("pageshow", showTotal);
  document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
}

export const followDelivery = `(${follow.toString()})();`;
