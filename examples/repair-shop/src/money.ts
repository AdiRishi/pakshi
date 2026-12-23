const pounds = new Intl.NumberFormat("en-GB", {
  style: "currency",
  currency: "GBP",
  trailingZeroDisplay: "stripIfInteger",
});

export function formatPounds(amount: number) {
  return pounds.format(amount);
}

export function formatPence(pence: number) {
  return pounds.format(pence / 100);
}
