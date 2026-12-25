import { Link } from "@tanstack/react-router";

import { type Language, type TextLanguage, words } from "../languages";
import { type SectionName, sections } from "../sections";
import type { Teaser } from "../stories";
import { Flag } from "./flag";
import { Photo } from "./photo";

const sectionOf = (name: SectionName) =>
  sections.find(({ names }) => names.fr === name) ?? sections[0];

export function SectionLink({ name, edition }: { name: SectionName; edition: Language }) {
  const section = sectionOf(name);
  return (
    <Link
      className="section-link"
      to="/$language/$section"
      params={{ language: edition, section: section.slug }}
    >
      <Flag name={section.flag} />
      {section.names[edition]}
    </Link>
  );
}

export function LanguageNote({ language, edition }: { language: TextLanguage; edition: Language }) {
  const note = words[edition].writtenIn[language];
  return note && <span className="language-note">{note}</span>;
}

export function StoryTeaser({
  story,
  edition,
  lead = false,
}: {
  story: Teaser;
  edition: Language;
  lead?: boolean;
}) {
  const Title = lead ? "h1" : "h3";
  const sizes = lead
    ? "(min-width: 60rem) min(53rem, 100vw - 29rem), 100vw"
    : "(min-width: 40rem) 25rem, 7rem";
  return (
    <article className={lead ? "teaser lead" : "teaser"}>
      <p className="teaser-top">
        <SectionLink name={story.section} edition={edition} />
        <LanguageNote language={story.language} edition={edition} />
      </p>
      <Title lang={story.language}>
        <Link to="/$language/articles/$slug" params={{ language: edition, slug: story.slug }}>
          {story.title}
        </Link>
      </Title>
      {story.photo && <Photo image={story.photo} sizes={sizes} priority={lead} />}
      {story.standfirst && <p lang={story.language}>{story.standfirst}</p>}
    </article>
  );
}

/** The lookout's register: every arrival with its hour, under its day. */
export function Register({ stories, edition }: { stories: readonly Teaser[]; edition: Language }) {
  const days = [...Map.groupBy(stories, ({ day }) => day)];
  return days.map(([day, arrivals]) => (
    <section className="register" key={day}>
      <h3>{day}</h3>
      <ol>
        {arrivals.map((story) => (
          <li key={story.id}>
            <time dateTime={story.publishedAt}>{story.time}</time>
            <div>
              <Link
                className="register-title"
                lang={story.language}
                to="/$language/articles/$slug"
                params={{ language: edition, slug: story.slug }}
              >
                {story.title}
              </Link>
              <p className="teaser-top">
                <SectionLink name={story.section} edition={edition} />
                <LanguageNote language={story.language} edition={edition} />
              </p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  ));
}
