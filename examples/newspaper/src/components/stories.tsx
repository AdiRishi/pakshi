import { Link } from "@tanstack/react-router";

import { type Language, type TextLanguage, words } from "../languages";
import { sectionOf } from "../sections";
import type { Teaser } from "../stories";
import { Headline } from "./headline";
import { Photo } from "./photo";

export function SectionLink({ name, edition }: { name: string; edition: Language }) {
  const section = sectionOf(name);
  if (!section) return name;
  const { slug, names, paper } = section;
  return (
    <Link
      className="section-link"
      data-paper={paper}
      to="/$language/$section"
      params={{ language: edition, section: slug }}
    >
      {names[edition]}
    </Link>
  );
}

export function LanguageNote({ language, edition }: { language: TextLanguage; edition: Language }) {
  const note = words[edition].writtenIn[language];
  return note && <span className="language-note">{note}</span>;
}

/** A story on the coloured paper of its section. */
export function Bill({
  story,
  edition,
  lead = false,
}: {
  story: Teaser;
  edition: Language;
  lead?: boolean;
}) {
  const sizes = lead ? "(min-width: 60rem) 60vw, 100vw" : "(min-width: 40rem) 28rem, 100vw";
  return (
    <article className={lead ? "bill lead" : "bill"} data-paper={sectionOf(story.section)?.paper}>
      <div className="bill-text">
        <p className="about">
          <SectionLink name={story.section} edition={edition} />
          <LanguageNote language={story.language} edition={edition} />
        </p>
        {lead ? (
          <Headline title={story.title} lang={story.language} href={story.url} />
        ) : (
          <h3 lang={story.language}>
            <a href={story.url}>{story.title}</a>
          </h3>
        )}
        {story.standfirst && <p lang={story.language}>{story.standfirst}</p>}
      </div>
      {story.photo && <Photo image={story.photo} sizes={sizes} priority={lead} />}
    </article>
  );
}

/** The lookout's register: every arrival with its hour, under its day. */
export function Register({
  stories,
  edition,
  detailed = false,
}: {
  stories: readonly Teaser[];
  edition: Language;
  detailed?: boolean;
}) {
  const days = [...Map.groupBy(stories, ({ day }) => day)];
  return days.map(([day, arrivals]) => (
    <section className={detailed ? "register detailed" : "register"} key={day}>
      <h3>{day}</h3>
      <ol>
        {arrivals.map((story) => (
          <li key={story.id}>
            <time dateTime={story.publishedAt}>{story.time}</time>
            <div>
              <a className="register-title" lang={story.language} href={story.url}>
                {story.title}
              </a>
              {detailed && story.standfirst && <p lang={story.language}>{story.standfirst}</p>}
              <p className="about">
                <SectionLink name={story.section} edition={edition} />
                <LanguageNote language={story.language} edition={edition} />
              </p>
            </div>
            {detailed && story.photo && (
              <Photo image={story.photo} sizes="(min-width: 40rem) 13rem, 6rem" />
            )}
          </li>
        ))}
      </ol>
    </section>
  ));
}
