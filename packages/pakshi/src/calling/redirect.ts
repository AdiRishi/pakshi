import { closedPath, onlyPreviewPath } from "@repo/definition/wire";
import { type AnyRedirect, redirect } from "@tanstack/react-router";

import type { Context } from "./context.ts";

const pakshis = new WeakSet<AnyRedirect>();
/** Whether Pakshi leads the visitor there, and not the code of the site. */
export const isPakshisRedirect = (one: AnyRedirect) => pakshis.has(one);

function lead(href: string) {
  const one = redirect({ href, statusCode: 303 });
  pakshis.add(one);
  return one;
}

/** Goes to the sign-in page, which brings the visitor back to the page that they are on. */
export function signInRedirect({ origin, page }: Context, signInPath: string) {
  // A full address, because the router would look for Pakshi's own page among the site's routes.
  const href = new URL(signInPath, origin);
  href.searchParams.set("returnTo", page);
  return lead(href.href);
}

/** Keeps in the address of the sign-in page where somebody came from, also when it loads again. */
export const rememberInAddress = (signInPath: string, returnTo: string) =>
  redirect({ href: `${signInPath}?${new URLSearchParams({ returnTo })}`, replace: true });

/** Goes on from the sign-in page, for somebody who is signed in already. */
export const signedInRedirect = ({ origin }: Context, returnTo: string) =>
  lead(new URL(returnTo, origin).href);

/** Goes to the page that says why nothing happened, whatever the site's code would make of an error. */
export const previewRedirect = ({ origin }: Context) => lead(new URL(onlyPreviewPath, origin).href);

/** Goes to the page that says that the site's records are being restored. */
export const closedRedirect = ({ origin }: Context) => lead(new URL(closedPath, origin).href);
