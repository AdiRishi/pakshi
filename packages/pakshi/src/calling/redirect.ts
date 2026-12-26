import { closedPath, onlyPreviewPath } from "@repo/definition/wire";
import { redirect } from "@tanstack/react-router";

import type { Context } from "./context.ts";

/** Goes to the sign-in page, which brings the visitor back to the page that they are on. */
export function signInRedirect({ origin, page }: Context, signInPath: string) {
  // A full address, because the router would look for Pakshi's own page among the site's routes.
  const href = new URL(signInPath, origin);
  href.searchParams.set("returnTo", page);
  return redirect({ href: href.href, statusCode: 303 });
}

/** Goes to the page that says why nothing happened, whatever the site's code would make of an error. */
export const previewRedirect = ({ origin }: Context) =>
  redirect({ href: new URL(onlyPreviewPath, origin).href, statusCode: 303 });

/** Goes to the page that says that the site's records are being restored. */
export const closedRedirect = ({ origin }: Context) =>
  redirect({ href: new URL(closedPath, origin).href, statusCode: 303 });
