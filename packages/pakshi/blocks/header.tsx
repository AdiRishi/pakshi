import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { quiet } from "./parts";

/** Write these in the language of your site. */
const words = { menu: "Main", signIn: "Sign in", account: "Your account" };

interface HeaderProps {
  /** The name of the site, or its logo. It leads to the homepage. */
  readonly brand: ReactNode;
  /**
   * What `site.accounts.current()` gives, from the loader of the root route. `null` for a visitor who
   * isn't signed in. Leave it out on a site without accounts.
   */
  readonly account?: { readonly name: string | null } | null;
  /** The menu, as in `<Link to="/courses">Courses</Link>`, one after the other. */
  readonly children?: ReactNode;
}

export function Header({ brand, account, children }: HeaderProps) {
  return (
    <header data-block="header" className="border-border border-b">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 [reading-flow:flex-visual]">
        <Link
          to="/"
          className="min-w-0 flex-1 text-xl font-bold wrap-anywhere text-inherit no-underline"
        >
          {brand}
        </Link>
        <nav
          aria-label={words.menu}
          className="order-last flex w-full flex-wrap gap-x-5 underline-offset-4 *:inline-flex *:min-h-11 *:items-center *:text-inherit *:not-hover:not-data-[status=active]:no-underline *:hover:underline *:data-[status=active]:underline sm:order-none sm:w-auto"
        >
          {children}
        </nav>
        {/* The router doesn't know Pakshi's own pages. If you have named yours in `pages`, link to it. */}
        {account !== undefined && (
          <a href={account ? "/pakshi/account" : "/pakshi/sign-in"} className={quiet}>
            <bdi>{account ? (account.name ?? words.account) : words.signIn}</bdi>
          </a>
        )}
      </div>
    </header>
  );
}
