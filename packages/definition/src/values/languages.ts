/** What people call their own language, where browsers have no name for it. */
const ownNames = new Map([["mfe", "Kreol morisien"]]);

/** The name of a language, for somebody who reads `locale`. */
export const languageName = (tag: string, locale: string) =>
  new Intl.DisplayNames([locale], { type: "language", fallback: "none" }).of(tag) ??
  ownNames.get(new Intl.Locale(tag).language) ??
  tag;
