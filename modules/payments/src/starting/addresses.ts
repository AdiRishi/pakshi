import { Call } from "@repo/runtime";
import * as Effect from "effect/Effect";

import { SiteAddress } from "../providers.ts";

/** Pakshi's own page for a payment, or the page of the site that shows it inside. */
export const payUrl = Effect.fnUntraced(function* ({ secret }: { readonly secret: string }) {
  const site = yield* SiteAddress;
  const { payment: own } = (yield* Call).release.definition.pages;
  if (own === undefined) return new URL(`/pakshi/pay/${secret}`, site).href;
  const url = new URL(own, site);
  url.searchParams.set("pay", secret);
  return url.href;
});

export const manageUrl = Effect.fnUntraced(function* ({ secret }: { readonly secret: string }) {
  return new URL(`/pakshi/subscriptions/${secret}`, yield* SiteAddress).href;
});

/** A path of the site from a caller, which can never lead to another site. */
export const onSite = (path: string, site: URL) => {
  const url = URL.parse(path, site);
  return url?.origin === site.origin ? url : new URL("/", site);
};

/** The page of the site for people who paid. It isn't a proof that they did. */
export const returnUrl = Effect.fnUntraced(function* (path: string, payment: string) {
  const url = onSite(path, yield* SiteAddress);
  url.searchParams.set("payment", payment);
  return url.href;
});
