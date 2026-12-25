import { Link } from "@tanstack/react-router";

import { type Language, words } from "../languages";
import { sections } from "../sections";
import { Flag } from "./flag";

/** The mountains behind Port Louis, with the signal station that the newspaper is named after. */
const Horizon = () => (
  <svg
    className="horizon"
    viewBox="0 0 1200 170"
    preserveAspectRatio="xMaxYMax slice"
    aria-hidden="true"
  >
    <path
      className="far"
      d="M0 170V138l90-22 80 16 110-46 70 22 90-50 50 8 34-34 14 2 20 40 70 30 80-24 60 28 60-22 48-62 10-18a9 9 0 1 1 16 0l12 22 60 70 80 18 106-20v90z"
    />
    <path
      className="near"
      d="M0 170v-16l160-14 180 14 240-18 180 16 160-22 120-40 100-26 60 10v96z"
    />
    <path className="mast" d="M1178 70V8M1160 26h36" />
    <path className="pennant" d="M1178 9l-30 7 30 7z" />
  </svg>
);

export function Masthead({ language, today }: { language: Language; today: string }) {
  const { motto, search, searchLabel } = words[language];
  return (
    <header className="masthead">
      <Horizon />
      <div className="masthead-inner">
        <Link className="nameplate" to="/$language" params={{ language }}>
          La Vigie
        </Link>
        <p className="motto">
          {motto}
          <br />
          {today}
        </p>
        <form className="search-field" action={`/${language}/recherche`}>
          <input name="q" type="search" required maxLength={200} aria-label={searchLabel} />
          <button>{search}</button>
        </form>
      </div>
      <nav className="hoist" aria-label={words[language].sections}>
        {sections.map(({ slug, name, english, flag }) => (
          <Link key={slug} to="/$language/$section" params={{ language, section: slug }}>
            <Flag name={flag} />
            {language === "fr" ? name : english}
          </Link>
        ))}
      </nav>
    </header>
  );
}
