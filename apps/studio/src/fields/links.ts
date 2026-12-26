import { isSafeLink } from "@repo/definition/wire";

/** Adds what people leave out, as in "example.com" or "anna@example.com". */
export function completeAddress(text: string) {
  const address = text.trim();
  if (!address || /\s/u.test(address)) return undefined;
  if (isSafeLink(address)) return address;
  if (/^[^@/]+@[^@/]+\.[^@/]+$/u.test(address)) return `mailto:${address}`;
  if (/^[a-z][a-z\d+.-]*:/iu.test(address)) return undefined;
  return /^[^/.]+(?:\.[^/.]+)+(?:\/.*)?$/u.test(address) ? `https://${address}` : undefined;
}
