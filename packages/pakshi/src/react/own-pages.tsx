import { signInPage } from "@repo/definition/wire";
import { useLocation, useRouter } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";

import { cameFrom } from "#form-page";

import { PageFrame } from "./page-frame.tsx";

interface OwnPageProps {
  /** For the frame around it. The page inside has the colours and fonts of `pages.look`. */
  readonly className?: string;
}

/**
 * Pakshi's sign-in page, for a page of your own. Give the path of yours in
 * `pages: { signIn: "/welcome" }`, and your colours and fonts in `pages.look`. When they have signed
 * in, visitors go to the path in `?returnTo=` of your page, or else back to where they were before, or
 * else to `pages.afterSignIn`.
 */
export function SignIn(props: OwnPageProps): ReactNode {
  const router = useRouter();
  const [before] = useState(() => cameFrom(router.state.resolvedLocation?.href));
  // As the address has it, because the router leaves out what the page doesn't declare.
  const asked = useLocation({
    select: ({ searchStr }) => new URLSearchParams(searchStr).get("returnTo"),
  });
  const returnTo = asked ?? before;
  const src = returnTo === null ? signInPage : `${signInPage}?${new URLSearchParams({ returnTo })}`;
  return <PageFrame {...props} src={src} title="Sign in" room="17rem" />;
}

/**
 * The visitor's details, payments and subscriptions, for a page of your own. Give the path of yours
 * in `pages: { account: "/you" }`, and your colours and fonts in `pages.look`. Visitors who aren't signed in do that first.
 */
export function Account(props: OwnPageProps): ReactNode {
  // What grows is below the screen, so the page doesn't jump.
  return <PageFrame {...props} src="/pakshi/account" title="Your account" room="100svh" />;
}

/**
 * Pakshi's page for the address and the delivery of an order, for a page of your own. Give the path
 * of yours in `pages: { checkout: "/checkout" }`. `site.shop.checkout` then leads there. Its button
 * asks for the whole amount and leads to the payment provider. A provider's form that needs no page of
 * its own shows in the same place.
 */
export function Checkout(props: OwnPageProps): ReactNode {
  const order = useLocation({
    select: ({ searchStr }) => new URLSearchParams(searchStr).get("checkout") ?? "",
  });
  return (
    <PageFrame
      {...props}
      src={`/pakshi/checkout/${encodeURIComponent(order)}`}
      title="Your order"
      room="60rem"
    />
  );
}

/**
 * Pakshi's payment page, for a page of your own. Give the path of yours in
 * `pages: { payment: "/pay" }`, and your colours and fonts in `pages.look`. The `url` of a payment then leads there, and visitors go on to the
 * page that the payment names when they have paid.
 */
export function Payment(props: OwnPageProps): ReactNode {
  const payment = useLocation({
    select: ({ searchStr }) => new URLSearchParams(searchStr).get("pay") ?? "",
  });
  return (
    <PageFrame
      {...props}
      src={`/pakshi/pay/${encodeURIComponent(payment)}`}
      title="Your payment"
      room="32rem"
    />
  );
}
