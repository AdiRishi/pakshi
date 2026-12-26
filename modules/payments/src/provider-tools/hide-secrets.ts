/**
 * What a provider said, for staff and the log. Its words can repeat what we sent, so addresses, keys
 * and long numbers, such as a card's or a phone's, are taken out.
 */
export const hideSecrets = (words: string) =>
  words
    .replaceAll(/[^\s"'<>]+@[^\s"'<>]+/gu, "(address)")
    .replaceAll(/\b(?:sk|rk|pk|whsec|rzp)_[\w*]+/gu, "(key)")
    .replaceAll(/\+?\d(?:[ -]?\d){7,}/gu, "(number)")
    .slice(0, 300);
