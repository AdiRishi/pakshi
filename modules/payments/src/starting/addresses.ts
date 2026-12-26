import { Call } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { Payment } from "../books/rows.ts";
import { siteAddress } from "../site.ts";

/** Pakshi's own page for a payment, or the page of the site that shows it inside. */
export const payUrl = Effect.fnUntraced(function* ({
  secret,
  language,
  followsBrowser,
}: Pick<Payment, "secret" | "language" | "followsBrowser">) {
  const site = yield* siteAddress;
  const { pages, languages } = (yield* Call).release.definition;
  const { payment: own } = pages;
  if (own === undefined) return new URL(`/pakshi/pay/${secret}`, site).href;
  const url = new URL(own, site);
  url.searchParams.set("pay", secret);
  if (languages.length > 1 && !followsBrowser) url.searchParams.set("language", language);
  return url.href;
});

export const manageUrl = Effect.fnUntraced(function* ({ secret }: { readonly secret: string }) {
  return new URL(`/pakshi/subscriptions/${secret}`, yield* siteAddress).href;
});

/** A path of the site from a caller, which can never lead to another site. */
export const onSite = (path: string, site: URL) => {
  const url = URL.parse(path, site);
  return url?.origin === site.origin ? url : new URL("/", site);
};

/**
 * The page of the site for people who paid. It isn't a proof that they did. An order of the
 * shop has its ID in the path already.
 */
export const returnUrl = Effect.fnUntraced(function* (
  path: string,
  { id, goods }: { readonly id: string; readonly goods: string | null },
) {
  const url = onSite(path, yield* siteAddress);
  if (goods === null) url.searchParams.set("payment", id);
  return url.href;
});
