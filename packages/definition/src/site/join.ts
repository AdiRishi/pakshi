/** Who can sign in: anyone, whom staff invited, or besides those everybody at some domains. */
export type Join = "anyone" | "invited" | { readonly domains: readonly string[] };

/** The domains whose people can sign in, or `null` if the site doesn't ask for one. */
export const domainsIn = (join: Join | undefined) =>
  join === undefined || join === "anyone" || join === "invited" ? null : join.domains;

/** What follows the last @ of an address in lower case. */
const domainOf = (email: string) => email.slice(email.lastIndexOf("@") + 1);

/** Whether an address is at one of the domains of the site. */
export const isAtDomain = (join: Join, email: string) =>
  domainsIn(join)?.includes(domainOf(email)) ?? false;

/** Whether somebody with this address can sign in without an invitation. */
export const isOpenTo = (join: Join, email: string) => join === "anyone" || isAtDomain(join, email);
