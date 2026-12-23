import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import type { Locale } from "../locale";
import { messages } from "../messages";
import { Brand } from "./brand";

export function SiteHeader({ locale, children }: { locale: Locale; children?: ReactNode }) {
  const t = messages[locale];
  return (
    <div className="bg-foam">
      <div className="page flex flex-wrap items-center justify-between gap-x-8 gap-y-3 py-6">
        <Link to="/$locale/walks" params={{ locale }}>
          <Brand />
        </Link>
        <nav className="flex flex-wrap items-center gap-x-6 gap-y-2 font-medium">
          <Link
            to="/$locale/walks"
            params={{ locale }}
            activeOptions={{ exact: true, includeSearch: false }}
            className="link"
          >
            {t.calendar}
          </Link>
          <Link to="/" hrefLang="en" className="link">
            {t.privateWalks}
          </Link>
          {children}
        </nav>
      </div>
    </div>
  );
}
