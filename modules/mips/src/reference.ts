/**
 * mIPS takes 5 to 25 letters and digits as the name of an order. The 128 bits of a UUID fit in 25
 * digits to the base 36, so the order names the checkout and nothing has to be looked up.
 */
export function referenceOf(checkout: string) {
  if (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/u.test(checkout)) return null;
  return BigInt(`0x${checkout.replaceAll("-", "")}`)
    .toString(36)
    .padStart(25, "0");
}

/** `null` for an order that Pakshi didn't make. */
export function checkoutOf(reference: string) {
  if (!/^[a-z\d]{25}$/u.test(reference)) return null;
  let value = 0n;
  for (const digit of reference) value = value * 36n + BigInt(Number.parseInt(digit, 36));
  const hex = value.toString(16).padStart(32, "0");
  if (hex.length !== 32) return null;
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/u, "$1-$2-$3-$4-$5");
}
