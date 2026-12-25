/** A value that nobody can guess, for a cookie. */
export const newSecret = () => crypto.getRandomValues(new Uint8Array(32)).toHex();
