/** What a way of delivery changes on the page, by its ID. */
export const ofDelivery = {
  price: "delivery-price",
  total: "delivery-total",
  button: "delivery-button",
} as const;

/** Shows what the order costs with the way that is chosen. The server wrote it beside each of them. */
export const followDelivery = `
{
  const { form } = document.querySelector('[name="seen"]');
  const showTotal = () => {
    const chosen = form.querySelector('[name="delivery"]:checked');
    if (!chosen) return;
    for (const [part, id] of ${JSON.stringify(Object.entries(ofDelivery))})
      document.getElementById(id).textContent = chosen.dataset[part];
    form.elements.namedItem("total").value = chosen.dataset.amount;
  };
  form.addEventListener("change", showTotal);
  // A browser remembers what was chosen when somebody comes back to the page.
  addEventListener("pageshow", showTotal);
}`;
