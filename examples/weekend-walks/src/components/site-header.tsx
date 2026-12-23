import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import type { Locale } from "../locale";
import { messages } from "../messages";
import { Brand } from "./brand";
import { PrivateWalksLink } from "./private-walks-link";

export function SiteHeader({ locale, children }: { locale: Locale; children?: ReactNode }) {
  const t = messages[locale];
  return (
    <header className="bg-foam">
      <div className="page flex flex-wrap items-center justify-between gap-x-8 gap-y-3 py-6">
        <Link to="/$locale/walks" params={{ locale }}>
          <Brand />
        </Link>
        <nav className="grid grid-cols-[auto_auto] items-center gap-x-6 gap-y-2 font-medium sm:flex sm:flex-wrap">
          <Link
            to="/$locale/walks"
            params={{ locale }}
            activeOptions={{ exact: true, includeSearch: false }}
            className="link"
          >
            {t.calendar}
          </Link>
          <PrivateWalksLink locale={locale}>{t.privateWalks}</PrivateWalksLink>
          <Link to="/$locale/account" params={{ locale }} className="link">
            {t.account}
          </Link>
          {children}
        </nav>
      </div>
    </header>
  );
}
