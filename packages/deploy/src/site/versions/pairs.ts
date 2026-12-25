/** Names and values as words, for the tags that Cloudflare keeps with a script or a version. */
export const writePairs = (pairs: { readonly [name: string]: string }) =>
  Object.entries(pairs).map(([name, value]) => `${name}=${value}`);

/** Words without a "=" were written by somebody else, and are left out. */
export const readPairs = (words: readonly string[]) =>
  Object.fromEntries(
    words.flatMap((word) => {
      const end = word.indexOf("=");
      return end < 0 ? [] : [[word.slice(0, end), word.slice(end + 1)]];
    }),
  );
