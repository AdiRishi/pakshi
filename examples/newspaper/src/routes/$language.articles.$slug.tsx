import { createFileRoute, Link } from "@tanstack/react-router";
import { RichText, seoHead } from "pakshi/react";

import { onPhones, Photo } from "../components/photo";
import { LanguageNote, SectionLink, StoryTeaser } from "../components/stories";
import { words } from "../languages";
import { newsArticle } from "../news-article";
import { openStory } from "../pages";

export const Route = createFileRoute("/$language/articles/$slug")({
  loader: ({ params }) => openStory({ data: params }),
  head: ({ loaderData }) => {
    if (!loaderData) return {};
    const data = JSON.stringify(newsArticle(loaderData)).replaceAll("<", "\\u003c");
    return {
      ...seoHead(loaderData.seo),
      scripts: [{ type: "application/ld+json", children: data }],
    };
  },
  component: StoryPage,
});

function StoryPage() {
  const { language: edition } = Route.useParams();
  const story = Route.useLoaderData();
  const { authors, body, corrections, language, photo, topics } = story;
  const text = words[edition];
  return (
    <>
      <article className="story">
        <header>
          <p className="teaser-top">
            <SectionLink name={story.section} edition={edition} />
            <LanguageNote language={language} edition={edition} />
          </p>
          <h1 lang={language}>{story.title}</h1>
          {story.standfirst && (
            <p className="standfirst" lang={language}>
              {story.standfirst}
            </p>
          )}
          <p className="byline">
            {text.by}{" "}
            {authors.map(({ id, name, slug }, place) => (
              <span key={id}>
                {place > 0 && ", "}
                <Link to="/$language/auteurs/$slug" params={{ language: edition, slug }}>
                  {name}
                </Link>
              </span>
            ))}
            <br />
            <time dateTime={story.publishedAt}>
              {text.published} {story.day}, {story.time} ({text.portLouisTime})
            </time>
            {corrections.length > 0 && (
              <>
                <br />
                <a href="#corrections">{text.corrected}</a>
              </>
            )}
          </p>
          {text.onlyIn[language] && <p className="only-in">{text.onlyIn[language]}</p>}
          {story.inBothLanguages && (
            <p className="only-in">
              <a
                href={`/${edition === "fr" ? "en" : "fr"}/articles/${story.slug}`}
                lang={edition === "fr" ? "en" : "fr"}
              >
                {text.translation}
              </a>
            </p>
          )}
        </header>
        {photo && (
          <figure className="main-photo">
            <Photo image={photo} sizes={`(min-width: 60rem) 56rem, ${onPhones}`} priority />
            <figcaption>
              {story.photoCaption} <cite>{story.photoCredit}</cite>
            </figcaption>
          </figure>
        )}
        {body && (
          <div lang={language}>
            <RichText
              className="text"
              value={body}
              blocks={{
                citation: ({ words: said, who }) => (
                  <blockquote className="pull-quote">
                    <p>{said}</p>
                    <cite>{who}</cite>
                  </blockquote>
                ),
                photo: ({ image, caption, credit }) => (
                  <figure>
                    <Photo image={image} sizes={`(min-width: 40rem) 38rem, ${onPhones}`} />
                    <figcaption>
                      {caption} <cite>{credit}</cite>
                    </figcaption>
                  </figure>
                ),
                faits: ({ title, lines }) => (
                  <aside className="facts">
                    <h2>{title}</h2>
                    <ul>
                      {lines
                        .split("\n")
                        .filter((line) => line.trim())
                        .map((line) => (
                          <li key={line}>{line}</li>
                        ))}
                    </ul>
                  </aside>
                ),
              }}
            />
          </div>
        )}
        {corrections.length > 0 && (
          <section className="corrections" id="corrections">
            <h2>{text.corrections}</h2>
            {corrections.map(({ id, when, text: correction }) => (
              <p key={id}>
                {when && (
                  <strong>
                    {text.correctedAt} {when}.{" "}
                  </strong>
                )}
                {correction}
              </p>
            ))}
          </section>
        )}
        {topics.length > 0 && (
          <p className="topics">
            {text.storyTopics}{" "}
            {topics.map(({ id, name, slug }, place) => (
              <span key={id}>
                {place > 0 && ", "}
                <Link to="/$language/sujets/$slug" params={{ language: edition, slug }}>
                  {name}
                </Link>
              </span>
            ))}
          </p>
        )}
      </article>
      {story.next.length > 0 && (
        <section className="next">
          <h2>{text.readNext}</h2>
          <div>
            {story.next.map((other) => (
              <StoryTeaser
                key={other.id}
                story={other}
                edition={edition}
                photo="(min-width: 40rem) 22rem, 6.5rem"
              />
            ))}
          </div>
        </section>
      )}
    </>
  );
}
