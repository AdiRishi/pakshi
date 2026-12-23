import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { type Locale, defaultLocale } from "../locale";

interface PrivateWalksLinkProps {
  locale: Locale;
  lang?: Locale;
  children: ReactNode;
}

/** The default language lives at the site's root. */
export function PrivateWalksLink({ locale, ...props }: PrivateWalksLinkProps) {
  return locale === defaultLocale ? (
    <Link to="/" className="link" hrefLang={props.lang} {...props} />
  ) : (
    <Link
      to="/$locale/private-walks"
      params={{ locale }}
      className="link"
      hrefLang={props.lang}
      {...props}
    />
  );
}
