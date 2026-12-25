import { createHash } from "node:crypto";

/** How a secret is stored, and how one is named to somebody who may not have it. */
export const hashOf = (secret: string) => createHash("sha256").update(secret).digest("hex");

/**
 * The page on which somebody lets this computer act for them. It gets the hash of a secret that
 * stays here, and shows a code. Only both together make a login, so whoever sends this link to
 * somebody else has the secret and never sees the code.
 */
export function connectAddress(
  site: string,
  { secret, computer }: { readonly secret: string; readonly computer: string },
) {
  const address = new URL("/connect", site);
  address.searchParams.set("request", hashOf(secret));
  address.searchParams.set("computer", computer);
  return address.href;
}
