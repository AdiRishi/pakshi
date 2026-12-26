/**
 * Whether a link in a text may lead there: to another website, to a page of this one, to an email
 * address or to a phone number. Anything else, such as `javascript:`, could run code. A browser reads
 * a backslash as a slash and skips a tab, so with one of them a path leads to another website.
 */
export const isSafeLink = (address: string) =>
  /^(?:https?:\/\/|mailto:|tel:|\/(?![/\\\s])|#)/iu.test(address);
