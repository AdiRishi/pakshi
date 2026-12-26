/** A page of this site, by its collection and its ID. */
export interface SitePage {
  readonly collection: string;
  readonly id: string;
}

/**
 * How a link is kept that somebody chose among the pages of the site. It follows the page to another
 * address, and leads nowhere while the page isn't online. `ending` is something like `#prices`.
 */
export const linkToPage = ({ collection, id }: SitePage, ending = "") =>
  `pakshi-page:${collection}/${id}${ending}`;
/**
 * The page that a kept link leads to, or `undefined` for any other link. The name of a collection can
 * have a slash, as in "shop/products", and an ID has none.
 */
export function linkedPage(link: string): (SitePage & { readonly ending: string }) | undefined {
  const [, collection, id, ending = ""] =
    /^pakshi-page:([^?#]+)\/([^/?#]+)(.*)$/su.exec(link) ?? [];
  return collection === undefined || id === undefined ? undefined : { collection, id, ending };
}

/**
 * Whether a link may lead there: to another website, to a page of this one, to an email address or
 * to a phone number. Anything else, such as `javascript:`, could run code. A browser reads a
 * backslash as a slash and skips a tab, so with one of them a path leads to another website.
 */
export const isSafeLink = (address: string) =>
  /^(?:https?:\/\/|mailto:|tel:|\/(?![/\\\s])|#)/iu.test(address) ||
  linkedPage(address) !== undefined;
