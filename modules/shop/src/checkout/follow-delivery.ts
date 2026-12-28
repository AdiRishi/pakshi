/** What a way of delivery or of paying changes on the page, by its ID. */
export const ofDelivery = {
  price: "delivery-price",
  total: "delivery-total",
  tax: "delivery-tax",
  button: "delivery-button",
  fee: "cash-fee",
  rounding: "cash-rounding",
  choice: "cash-choice",
} as const;

/** Shows the totals that the server wrote beside each delivery. */
function follow(ids: typeof ofDelivery) {
  const form = document.querySelector<HTMLInputElement>('[name="seen"]')?.form;
  if (!form) return;
  const showTotal = () => {
    const chosen = form.querySelector<HTMLInputElement>('[name="delivery"]:checked');
    if (!chosen) return;
    const { dataset } = chosen;
    const choice = document.getElementById(ids.choice);
    const cash = choice?.querySelector<HTMLInputElement>('[value="cash"]');
    if (choice) choice.hidden = !dataset.cashSeen;
    if (cash && !choice?.querySelector('[value="online"]')) cash.checked = true;
    const isCash = dataset.cashSeen && cash?.checked;
    document.getElementById(ids.price)!.textContent = dataset.price!;
    document.getElementById(ids.total)!.textContent = (isCash ? dataset.cashTotal : dataset.total)!;
    document.getElementById(ids.button)!.textContent = (
      isCash ? dataset.cashButton : dataset.button
    )!;
    for (const key of ["fee", "rounding", "tax"] as const) {
      const row = document.getElementById(ids[key]);
      if (!row) continue;
      const value =
        key === "tax" ? (isCash ? dataset.cashTax : dataset.tax) : isCash && dataset[key];
      row.hidden = !value;
      row.querySelector("dd")!.textContent = value || "";
    }
    form.querySelector<HTMLInputElement>('[name="seen"]')!.value = (
      isCash ? dataset.cashSeen : dataset.seen
    )!;
  };
  form.addEventListener("change", showTotal);
  // A browser remembers what was chosen when somebody comes back to the page.
  addEventListener("pageshow", showTotal);
}

export const followDelivery = `(${follow.toString()})(${JSON.stringify(ofDelivery)});`;
