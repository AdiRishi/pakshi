import { createFileRoute } from "@tanstack/react-router";
import { RichText } from "pakshi/react";

import { Headline } from "../components/headline";
import { Photo } from "../components/photo";
import { Bill, LanguageNote, SectionLink } from "../components/stories";
import { otherThan, words } from "../languages";
import { newsArticle } from "../news-article";
import { openStory } from "../pages";
import { sectionOf } from "../sections";

export const Route = createFileRoute("/$language/articles/$slug")({
  loader: ({ params }) => openStory(params),
  head: ({ loaderData }) => {
    if (!loaderData) return {};
    const data = JSON.stringify(newsArticle(loaderData)).replaceAll("<", "\\u003c");
    return { scripts: [{ type: "application/ld+json", children: data }] };
  },
  component: StoryPage,
});

function StoryPage() {
  const { language: edition } = Route.useParams();
  const story = Route.useLoaderData();
  const { authors, body, corrections, language, photo, topics } = story;
  const text = words[edition];
  const other = otherThan(edition);
  const translation = story.seo.languages.find((one) => one.language === other);
  return (
    <>
      <article className="story" data-paper={sectionOf(story.section)?.paper}>
        <div className="story-top">
          <header>
            <p className="about">
              <SectionLink name={story.section} edition={edition} />
              <LanguageNote language={language} edition={edition} />
            </p>
            <Headline title={story.title} lang={language} />
            {story.standfirst && (
              <p className="standfirst" lang={language}>
                {story.standfirst}
              </p>
            )}
            <p className="byline">
              {text.by}{" "}
              {authors.map(({ id, name, url }, place) => (
                <span key={id}>
                  {place > 0 && ", "}
                  <a href={url}>{name}</a>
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
            {language === edition && translation && (
              <p className="only-in">
                <a href={translation.url} lang={other}>
                  {text.translation}
                </a>
              </p>
            )}
          </header>
          {photo && (
            <figure className="main-photo">
              <Photo image={photo} sizes="(min-width: 60rem) 60vw, 100vw" priority />
              <figcaption>
                {story.photoCaption} <cite>{story.photoCredit}</cite>
              </figcaption>
            </figure>
          )}
        </div>
        <div lang={language}>
          <RichText
            className="text"
            value={body}
            blocks={{
              quote: ({ words: said, who }) => (
                <blockquote className="pull-quote">
                  <p>{said}</p>
                  <cite>{who}</cite>
                </blockquote>
              ),
              photo: ({ image, caption, credit }) => (
                <figure>
                  <Photo image={image} sizes="(min-width: 40rem) 38rem, 100vw" />
                  <figcaption>
                    {caption} <cite>{credit}</cite>
                  </figcaption>
                </figure>
              ),
              facts: ({ title, lines }) => (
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
        {corrections.length > 0 && (
          <section className="corrections" id="corrections">
            <h2>{text.corrections}</h2>
            {corrections.map(({ id, when, text: correction }) => (
              <p key={id}>
                <strong>
                  {text.correctedAt} {when}.
                </strong>{" "}
                {correction}
              </p>
            ))}
          </section>
        )}
        {topics.length > 0 && (
          <p className="topics">
            {text.storyTopics}{" "}
            {topics.map(({ id, name, url }, place) => (
              <span key={id}>
                {place > 0 && ", "}
                <a href={url}>{name}</a>
              </span>
            ))}
          </p>
        )}
      </article>
      {story.next.length > 0 && (
        <section className="next">
          <h2>{text.readNext}</h2>
          <div className="wall">
            {story.next.map((other) => (
              <Bill key={other.id} story={other} edition={edition} />
            ))}
          </div>
        </section>
      )}
    </>
  );
}
