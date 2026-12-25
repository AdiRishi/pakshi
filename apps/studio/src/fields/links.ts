/** What a link in a text may open. Anything else, such as `javascript:`, could run code. */
export const isSafeAddress = (address: string) =>
  /^(?:https?:\/\/|mailto:|tel:|\/(?!\/)|#)/iu.test(address);

/** Adds what people leave out, as in "example.com" or "anna@example.com". */
export function completeAddress(text: string) {
  const address = text.trim();
  if (!address || /\s/u.test(address)) return undefined;
  if (isSafeAddress(address)) return address;
  if (/^[^@/]+@[^@/]+\.[^@/]+$/u.test(address)) return `mailto:${address}`;
  if (/^[a-z][a-z\d+.-]*:/iu.test(address)) return undefined;
  return /^[^/.]+(?:\.[^/.]+)+(?:\/.*)?$/u.test(address) ? `https://${address}` : undefined;
}
