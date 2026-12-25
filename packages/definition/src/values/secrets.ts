const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

/** A value that nobody can guess, for a cookie, a link or a key. */
export const newSecret = (bytes = 32) => hex(crypto.getRandomValues(new Uint8Array(bytes)));

/**
 * Whether somebody who knows the secret signed this text with HMAC and SHA-256, and wrote the
 * signature in hexadecimal digits. How long it takes says nothing about the right one.
 */
export async function isSigned(secret: string, signature: string, text: string) {
  if (!/^[\da-f]{64}$/iu.test(signature)) return false;
  const encoder = new TextEncoder();
  const algorithm = { name: "HMAC", hash: "SHA-256" };
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), algorithm, false, [
    "verify",
  ]);
  const bytes = Uint8Array.from(signature.match(/../gu) ?? [], (pair) => Number.parseInt(pair, 16));
  return crypto.subtle.verify("HMAC", key, bytes, encoder.encode(text));
}

/** The SHA-256 of a text in hexadecimal digits. A database keeps this instead of a secret. */
export const sha256 = async (text: string) =>
  hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));

/** Proves that somebody with the secret has written the text, in hexadecimal digits. */
export async function hmac(secret: string, text: string) {
  const encoder = new TextEncoder();
  const algorithm = { name: "HMAC", hash: "SHA-256" };
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), algorithm, false, [
    "sign",
  ]);
  return hex(new Uint8Array(await crypto.subtle.sign(algorithm, key, encoder.encode(text))));
}
