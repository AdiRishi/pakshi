import { closedPath, onlyPreviewPath } from "@repo/definition/wire";
import { type AnyRedirect, redirect } from "@tanstack/react-router";

import { type Context, originOf } from "./context.ts";

const pakshis = new WeakSet<AnyRedirect>();
/** Whether Pakshi leads the visitor there, and not the code of the site. */
export const isPakshisRedirect = (one: AnyRedirect) => pakshis.has(one);

function lead(href: string) {
  const one = redirect({ href, statusCode: 303 });
  pakshis.add(one);
  return one;
}

/** Goes to the sign-in page, which brings the visitor back to the page that they are on. */
export function signInRedirect(context: Context, signInPath: string) {
  // A full address, because the router would look for Pakshi's own page among the site's routes.
  const href = new URL(signInPath, originOf(context));
  href.searchParams.set("returnTo", context.page);
  return lead(href.href);
}

/** Keeps in the address of the sign-in page where somebody came from, also when it loads again. */
export const rememberInAddress = (signInPath: string, returnTo: string) =>
  redirect({ href: `${signInPath}?${new URLSearchParams({ returnTo })}`, replace: true });

/** Goes on from a page that has nothing left to do, such as the sign-in page for whoever is signed in. */
export const leadOn = (context: Context, returnTo: string) =>
  lead(new URL(returnTo, originOf(context)).href);

/** Goes to the page that says why nothing happened, whatever the site's code would make of an error. */
export const previewRedirect = (context: Context) =>
  lead(new URL(onlyPreviewPath, originOf(context)).href);

/** Goes to the page that says that the site's records are being restored. */
export const closedRedirect = (context: Context) =>
  lead(new URL(closedPath, originOf(context)).href);
