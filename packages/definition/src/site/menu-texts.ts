type Texts = Readonly<Record<string, string>> | null;

/** What staff wrote in this language, or else in the first one of the site. */
const writtenFor = (texts: Texts, language: string, first: string) =>
  texts?.[language] || texts?.[first] || undefined;

/**
 * The same, or else in any language. The first one of a site can change after staff wrote a menu, and
 * another language is better than nothing.
 */
export const menuTextFor = (texts: Texts, language: string, first: string) =>
  writtenFor(texts, language, first) ?? Object.values(texts ?? {}).find(Boolean);

interface Named {
  /** What staff wrote for the entry. */
  readonly label: Texts;
  /** What its page is called in this language. */
  readonly title: string | undefined;
}

/** What visitors read of an entry that leads to a page. What staff wrote wins over the title. */
export const menuLabelFor = ({ label, title }: Named, language: string, first: string) =>
  writtenFor(label, language, first) ?? title ?? menuTextFor(label, language, first);
