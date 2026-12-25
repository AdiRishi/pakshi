import { Link } from "@tanstack/react-router";

import { type Language, words } from "../languages";
import { sections } from "../sections";

export function Footer({ language, photos }: { language: Language; photos: string }) {
  const text = words[language];
  return (
    <footer className="footer">
      <nav aria-label="La Vigie">
        <Link to="/$language/lettre" params={{ language }}>
          {text.letter}
        </Link>
        <Link to="/$language/informer" params={{ language }}>
          {text.tip}
        </Link>
        <Link to="/$language/sujets" params={{ language }}>
          {text.topics}
        </Link>
        <Link to="/$language/auteurs" params={{ language }}>
          {text.authors}
        </Link>
      </nav>
      <p>
        {text.feeds} <a href={`/${language}/rss.xml`}>La Vigie</a>
        {sections.map(({ slug, name, english }) => (
          <span key={slug}>
            , <a href={`/${language}/${slug}/rss.xml`}>{language === "fr" ? name : english}</a>
          </span>
        ))}
      </p>
      <PhotoSwitch language={language} photos={photos} />
      <p>{text.invented}</p>
    </footer>
  );
}

export function PhotoSwitch({ language, photos }: { language: Language; photos: string }) {
  const { showPhotos, hidePhotos } = words[language];
  return (
    <form action="/photos" method="post">
      <button className="plain" name="photos" value={photos === "on" ? "off" : "on"}>
        {photos === "on" ? hidePhotos : showPhotos}
      </button>
    </form>
  );
}
