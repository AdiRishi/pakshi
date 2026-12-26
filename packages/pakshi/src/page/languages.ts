/** A browser sends "*" too, and anybody can send anything. */
function isLanguage(tag: string) {
  try {
    return Intl.getCanonicalLocales(tag).length === 1;
  } catch {
    return false;
  }
}

/** The tags of `Accept-Language`, or of a page: "en-GB,en;q=0.9". The first is the one that they like best. */
export const languagesIn = (reads: string) =>
  reads
    .split(",")
    .map((one) => (one.split(";", 1)[0] ?? "").trim())
    .filter(isLanguage);
