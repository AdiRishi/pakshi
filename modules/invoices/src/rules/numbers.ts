import type { Document } from "../contract/document.ts";

/** Such as "GSTIN 08AAPFR1234C1Z5". A number that begins with its name says it only once. */
export const withName = (name: string, number: string) =>
  number.toLowerCase().startsWith(name.toLowerCase()) ? number : `${name} ${number}`;

export function buyerNumbers(buyer: Document["buyer"]) {
  if (buyer.kind === "individual") return [];
  const { taxNumber, otherNumbers } = buyer;
  const numbers = taxNumber ? [taxNumber, ...otherNumbers] : otherNumbers;
  return numbers.map(({ name, number }) => withName(name, number));
}
