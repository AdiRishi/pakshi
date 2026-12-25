import { useLocation } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { PageFrame } from "./page-frame.tsx";

interface OwnPageProps {
  /** For the frame around it. The page inside has the colours that staff set in Studio. */
  readonly className?: string;
}

/**
 * Pakshi's sign-in page, for a page of your own. Give the path of yours in
 * `pages: { signIn: "/welcome" }`. When they have signed in, visitors go back to where they were.
 */
export function SignIn(props: OwnPageProps): ReactNode {
  // As the address has it, because the router leaves out what the page doesn't declare.
  const returnTo = useLocation({
    select: ({ searchStr }) => new URLSearchParams(searchStr).get("returnTo") ?? "/",
  });
  const src = `/pakshi/sign-in?${new URLSearchParams({ returnTo })}`;
  return <PageFrame {...props} src={src} title="Sign in" room="28rem" />;
}

/**
 * The visitor's details, payments and subscriptions, for a page of your own. Give the path of yours
 * in `pages: { account: "/you" }`. Visitors who aren't signed in do that first.
 */
export function Account(props: OwnPageProps): ReactNode {
  // What grows is below the screen, so the page doesn't jump.
  return <PageFrame {...props} src="/pakshi/account" title="Your account" room="100svh" />;
}

/**
 * Pakshi's page for the address and the delivery of an order, for a page of your own. Give the path
 * of yours in `pages: { checkout: "/checkout" }`. `site.shop.checkout` then leads there. The payment
 * follows in the same place, unless it has a page of your own too.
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
 * `pages: { payment: "/pay" }`. The `url` of a payment then leads there, and visitors go on to the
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
