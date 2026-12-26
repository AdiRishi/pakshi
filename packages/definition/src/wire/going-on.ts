import { sha256 } from "../values/secrets.ts";

/**
 * Stands in the address that somebody comes back to once they have signed in, if something that they
 * have filled in waits for that. It has the ID under which their browser keeps it.
 */
export const goOnParameter = "pakshi-go-on";

/**
 * What the cookie `waiting` says to the sign-in page: that it is sent afterwards, with the site's own words
 * behind it, or that somebody looks at it first.
 */
export const isSentAfterwards = "sent ";
export const isOnlyKept = "kept";

/** What a browser remembers of the account that it had last. Nobody finds the account with it. */
export const markOf = async (accountId: string) => (await sha256(accountId)).slice(0, 16);
