import { languagesIn } from "./languages.ts";

const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
const codes = letters.flatMap((first) => letters.map((second) => first + second));

/** What people write for their country, and no list of names has. */
const alsoCalled = new Map([
  ["uk", "GB"],
  ["great britain", "GB"],
  ["britain", "GB"],
  ["england", "GB"],
  ["scotland", "GB"],
  ["wales", "GB"],
  ["northern ireland", "GB"],
  ["usa", "US"],
  ["america", "US"],
  ["united states of america", "US"],
  ["uae", "AE"],
  ["holland", "NL"],
]);

/**
 * The code of a country that somebody wrote as a name, in a language that they read or in English. What
 * isn't one goes on as it is, and the check of the address says so.
 */
export function countryCode(written: string, reads: string) {
  const text = written.trim().toLowerCase().replaceAll(".", "").replace(/^the /u, "");
  const known = alsoCalled.get(text);
  if (known !== undefined) return known;
  if (text.length < 3) return text.toUpperCase();
  for (const language of [...languagesIn(reads), "en"]) {
    const names = new Intl.DisplayNames([language], { type: "region", fallback: "none" });
    const code = codes.find((one) => names.of(one)?.toLowerCase() === text);
    if (code !== undefined) return code;
  }
  return written;
}
