/** What a way of delivery or of paying changes on the page, by its ID. */
export const ofDelivery = {
  price: "delivery-price",
  total: "delivery-total",
  button: "delivery-button",
} as const;
/** The rows for the fee, and the choice of how to pay. */
export const ofCash = { fee: "cash-fee", choice: "cash-choice" } as const;

/** Shows what the order costs with the ways that are chosen. The server wrote it beside each delivery. */
export const followDelivery = `
{
  const { form } = document.querySelector('[name="seen"]');
  const showTotal = () => {
    const chosen = form.querySelector('[name="delivery"]:checked');
    if (!chosen) return;
    const { dataset } = chosen;
    const choice = document.getElementById("${ofCash.choice}");
    const cash = choice?.querySelector('[value="cash"]');
    const online = choice?.querySelector('[value="online"]');
    const canPayCash = dataset.cashAmount !== undefined;
    if (choice) choice.hidden = !canPayCash;
    const isCash = canPayCash && cash?.checked === true;
    const totals = isCash
      ? { total: dataset.cashTotal, button: dataset.cashButton }
      : { total: dataset.total, button: dataset.button };
    for (const [part, id] of ${JSON.stringify(Object.entries(ofDelivery))})
      document.getElementById(id).textContent = { price: dataset.price, ...totals }[part];
    const fee = document.getElementById("${ofCash.fee}");
    if (fee) fee.hidden = !isCash;
    if (!online && cash) cash.checked = true;
    form.elements.namedItem("total").value = isCash ? dataset.cashAmount : dataset.amount;
  };
  form.addEventListener("change", showTotal);
  // A browser remembers what was chosen when somebody comes back to the page.
  addEventListener("pageshow", showTotal);
}`;
