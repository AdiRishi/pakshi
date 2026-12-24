// A 128-bit checkout UUID fits in mIPS's 25 alphanumeric characters in base 36.
export function orderReference(checkoutId: string) {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(checkoutId)) {
    throw new Error("A mIPS checkout needs a lowercase UUID.");
  }
  return BigInt("0x" + checkoutId.replaceAll("-", ""))
    .toString(36)
    .padStart(25, "0");
}

export function checkoutForReference(reference: string) {
  if (!/^[0-9a-z]{25}$/u.test(reference)) return null;
  let value = 0n;
  for (const digit of reference) value = value * 36n + BigInt(Number.parseInt(digit, 36));
  const hex = value.toString(16).padStart(32, "0");
  if (hex.length !== 32) return null;
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/u, "$1-$2-$3-$4-$5");
}
