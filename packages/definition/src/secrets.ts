const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

/** A value that nobody can guess, for a cookie, a link or a key. */
export const newSecret = (bytes = 32) => hex(crypto.getRandomValues(new Uint8Array(bytes)));

/** The SHA-256 of a text in hexadecimal digits. A database keeps this instead of a secret. */
export const sha256 = async (text: string) =>
  hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));
