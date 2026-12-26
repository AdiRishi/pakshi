/*
 * What an address is. Studio, an import and the site ask the same functions, so what one of them
 * accepts is what another one finds.
 */

const longest = 2000;

/**
 * What a visitor can be led to: a path of the site, or a whole web address with its scheme in small
 * letters. `null` for anything else. A browser reads a backslash as a slash, so `/\other.example`
 * would leave the site.
 */
export function readPlace(written: string): string | null {
  const text = written.trim().replace(/^https?:/iu, (scheme) => scheme.toLowerCase());
  if (text.length > longest || /[\s\\\p{Cc}]/u.test(text)) return null;
  const isWritten = /^(?:\/(?!\/)|https?:\/\/)/u.test(text);
  return isWritten && URL.canParse(text, "https://site") ? text : null;
}

/** What a menu can open: a place, an email to somebody, or a call. */
export function readLink(written: string): string | null {
  const text = written.trim().replace(/^(?:mailto|tel):/iu, (scheme) => scheme.toLowerCase());
  return /^(?:mailto|tel):[^\s\\\p{Cc}]+$/u.test(text) ? text : readPlace(text);
}

/** The part of a place that is on this site, also if somebody wrote its domain. `null` elsewhere. */
export function pathOnSite(place: string, site: string) {
  if (place.startsWith("/")) return place;
  const { host, pathname, search, hash } = new URL(place);
  // Whoever copies an old link of the site often has one with `http`.
  return host === new URL(site).host ? `${pathname}${search}${hash}` : null;
}

/**
 * One text for everything that means the same address: with a slash at its end or not, encoded or
 * not, in capitals or not, and however an accent is put together.
 */
export function oldPathOf(address: string) {
  const { pathname, search } = new URL(address, "https://site");
  const path = `${pathname.replace(/(?<=.)\/+$/u, "")}${search}`;
  try {
    return decodeURI(path).normalize("NFC").toLowerCase();
  } catch {
    return path.toLowerCase();
  }
}

/** Without what a newsletter or an advert adds after the `?`, which doesn't make it another page. */
export const withoutQuery = (path: string) => path.split("?", 1)[0] ?? path;

/** Pakshi answers these itself, or the first page of the site does. */
export function isNeverOld(path: string) {
  const bare = withoutQuery(path);
  return ["/", "/robots.txt", "/sitemap.xml"].includes(bare) || bare.startsWith("/pakshi/");
}
