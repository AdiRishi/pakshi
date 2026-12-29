import { Link, useLocation } from "@tanstack/react-router";

import { type Language, otherThan, words } from "../languages";
import { sections } from "../sections";
import { Nameplate } from "./nameplate";

/** The painted roof of a Port Louis veranda, with the sections pasted up under its fretwork. */
export function Masthead({ language, today }: { language: Language; today: string }) {
  const { motto, search, searchLabel, otherEdition } = words[language];
  const { href } = useLocation();
  const other = otherThan(language);
  return (
    <header className="masthead">
      <div className="roof">
        <Link className="nameplate" to="/$language" params={{ language }}>
          <Nameplate />
        </Link>
        <p className="motto">{motto}</p>
        <p className="today">{today}</p>
        <a
          className="other-edition"
          href={href.replace(/^\/\w+/, `/${other}`)}
          lang={other}
          hrefLang={other}
        >
          {otherEdition}
        </a>
        <form className="search-field" action={`/${language}/recherche`}>
          <input
            name="q"
            type="search"
            required
            maxLength={200}
            aria-label={searchLabel}
            placeholder={searchLabel}
          />
          <button>{search}</button>
        </form>
      </div>
      <div className="fretwork" />
      <nav className="sections" aria-label={words[language].sections}>
        {sections.map(({ slug, names, paper }) => (
          <Link
            key={slug}
            data-paper={paper}
            to="/$language/$section"
            params={{ language, section: slug }}
          >
            {names[language]}
          </Link>
        ))}
      </nav>
    </header>
  );
}
