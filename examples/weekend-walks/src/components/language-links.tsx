import { Link } from "@tanstack/react-router";

import { type Locale, locales } from "../locale";
import { messages } from "../messages";

/** Links to the same page in the other languages. */
export function LanguageLinks({ locale }: { locale: Locale }) {
  return locales
    .filter((other) => other !== locale)
    .map((other) => (
      <Link
        key={other}
        to="."
        params={(params) => ({ ...params, locale: other })}
        lang={other}
        hrefLang={other}
        className="link"
      >
        {messages[other].language}
      </Link>
    ));
}
