/**
 * Whether a link in a text may lead there: to another website, to a page of this one, to an email
 * address or to a phone number. Anything else, such as `javascript:`, could run code.
 */
export const isSafeLink = (address: string) =>
  /^(?:https?:\/\/|mailto:|tel:|\/(?!\/)|#)/iu.test(address);
