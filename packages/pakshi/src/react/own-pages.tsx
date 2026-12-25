import { useLocation, useRouter } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";

import { cameFrom } from "#form-page";

import { PageFrame } from "./page-frame.tsx";

/**
 * Pakshi's sign-in page, for a page of your own. Give the path of yours in
 * `pages: { signIn: "/welcome" }`, and your colours and fonts in `pages.look`. When they have signed
 * in, visitors go back to where they were before, or to the path in `?returnTo=` of your page.
 */
export function SignIn(): ReactNode {
  const router = useRouter();
  const [before] = useState(() => cameFrom(router.state.resolvedLocation?.href));
  // As the address has it, because the router leaves out what the page doesn't declare.
  const asked = useLocation({
    select: ({ searchStr }) => new URLSearchParams(searchStr).get("returnTo"),
  });
  const src = `/pakshi/sign-in?${new URLSearchParams({ returnTo: asked ?? before })}`;
  return <PageFrame src={src} title="Sign in" room="17rem" />;
}

/**
 * The visitor's details, payments and subscriptions, for a page of your own. Give the path of yours
 * in `pages: { account: "/you" }`, and your colours and fonts in `pages.look`. Visitors who aren't signed in do that first.
 */
export function Account(): ReactNode {
  // What grows is below the screen, so the page doesn't jump.
  return <PageFrame src="/pakshi/account" title="Your account" room="100svh" />;
}

/**
 * Pakshi's payment page, for a page of your own. Give the path of yours in
 * `pages: { payment: "/pay" }`, and your colours and fonts in `pages.look`. The `url` of a payment then leads there, and visitors go on to the
 * page that the payment names when they have paid.
 */
export function Payment(): ReactNode {
  const payment = useLocation({
    select: ({ searchStr }) => new URLSearchParams(searchStr).get("pay") ?? "",
  });
  return (
    <PageFrame
      src={`/pakshi/pay/${encodeURIComponent(payment)}`}
      title="Your payment"
      room="32rem"
    />
  );
}
