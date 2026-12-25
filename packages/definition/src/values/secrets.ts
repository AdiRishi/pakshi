const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

/** A value that nobody can guess, for a cookie, a link or a key. */
export const newSecret = (bytes = 32) => hex(crypto.getRandomValues(new Uint8Array(bytes)));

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
