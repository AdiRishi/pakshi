import { notFound } from "@tanstack/react-router";
import { getCookie, getRequestHeader, setCookie } from "@tanstack/react-start/server";
import { field, query, refused } from "pakshi";

import { formatDay, formatTime, formatWeekday } from "./dates";
import { openEntry, readChosen, translate } from "./editions";
import { type Language, languages } from "./languages";
import { sections } from "./sections";
import { site } from "./site";
import {
  arrangeFront,
  readNext,
  readStories,
  searchStories,
  storiesOfAuthor,
  storiesOfSection,
  storiesOfTopic,
  toTeaser,
} from "./stories";

const edition = { language: field.select({ options: languages }) };
const entryPage = { ...edition, slug: field.text() };
const listPage = { ...entryPage, after: field.text({ optional: true }) };

const readAuthors = (language: Language, ids: readonly string[]) =>
  site.data.authors.all({ language, where: { id: { in: ids } } });

const readTopics = (language: Language, ids: readonly string[]) =>
  site.data.topics.all({ language, where: { id: { in: ids } } });

/** The red line, in the reader's language if the editor wrote it. */
async function readAlert(edition: Language) {
  const [own, french] = await Promise.all([
    site.data.alert.get({ language: edition }),
    site.data.alert.get({ language: "fr" }),
  ]);
  const text = own.text ?? french.text;
  if (!own.shown || !text) return null;
  const [story] = await readChosen(own.storyId ? [own.storyId] : [], edition, readStories);
  return { text, language: own.text ? edition : "fr", slug: story?.slug };
}

export const openEdition = query({
  input: edition,
  run: async ({ input: { language } }) => ({
    alert: await readAlert(language),
    today: formatWeekday(site.now(), language),
    photos: getCookie("photos") ?? (getRequestHeader("Save-Data") === "on" ? "off" : "on"),
  }),
});

export const openFront = query({
  input: edition,
  run: async ({ input: { language } }) => {
    setCookie("edition", language, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
    return arrangeFront(language);
  },
});

export const openStory = query({
  input: entryPage,
  run: async ({ input: { language, slug } }) => {
    const story = await openEntry(slug, language, (key, from) =>
      site.data.stories.get(key, { language: from }),
    );
    const { body, seo, photoCredit, photoCaption, publishedAt, corrections } = story;
    const [authors, topics, next] = await Promise.all([
      readChosen(story.authorIds, language, readAuthors),
      readChosen(story.topicIds ?? [], language, readTopics),
      readNext(story, language),
    ]);
    return {
      ...toTeaser(story, language),
      body,
      seo,
      photoCredit,
      photoCaption,
      inBothLanguages: story.languages.length === languages.length,
      authors: authors.map(({ id, name, slug }) => ({ id, name, slug })),
      topics: topics.map(({ id, name, slug }) => ({ id, name, slug })),
      corrections: corrections.map(({ id, at, text }) => ({
        id,
        text,
        when: `${formatDay(at, language)}, ${formatTime(at, language)}`,
      })),
      changedAt: new Date(
        Math.max(Number(publishedAt), ...corrections.map(({ at }) => Number(at))),
      ).toISOString(),
      next,
    };
  },
});

export const openSection = query({
  input: listPage,
  run: async ({ input: { language, slug, after } }) => {
    const section = sections.find((one) => one.slug === slug);
    if (!section) throw notFound();
    return { section, ...(await storiesOfSection(section.names.fr, language, after)) };
  },
});

export const openTopic = query({
  input: listPage,
  run: async ({ input: { language, slug, after } }) => {
    const { id, name, intro, seo } = await openEntry(slug, language, (key, from) =>
      site.data.topics.get(key, { language: from }),
    );
    return { name, intro, seo, ...(await storiesOfTopic(id, language, after)) };
  },
});

export const openAuthor = query({
  input: listPage,
  run: async ({ input: { language, slug, after } }) => {
    const { id, name, role, bio, portrait, seo } = await openEntry(slug, language, (key, from) =>
      site.data.authors.get(key, { language: from }),
    );
    return { name, role, bio, portrait, seo, ...(await storiesOfAuthor(id, language, after)) };
  },
});

export const listTopics = query({
  input: edition,
  run: async ({ input: { language } }) => {
    const french = await site.data.topics.all({ language: "fr", orderBy: { name: "asc" } });
    const topics = await translate(french, language, readTopics);
    return topics.map(({ id, name, slug, intro }) => ({ id, name, slug, text: intro }));
  },
});

export const listAuthors = query({
  input: edition,
  run: async ({ input: { language } }) => {
    const french = await site.data.authors.all({ language: "fr", orderBy: { name: "asc" } });
    const authors = await translate(french, language, readAuthors);
    return authors.map(({ id, name, slug, role }) => ({ id, name, slug, text: role }));
  },
});

export const search = query({
  input: { ...edition, question: field.text({ optional: true, maxLength: 200 }) },
  run: async ({ input: { language, question } }) => {
    if (!question) return { state: "empty" as const, stories: [] };
    try {
      await site.rateLimit("search", { times: 30, per: "minute" });
    } catch (error) {
      if (refused(error, "too_many")) return { state: "wait" as const, stories: [] };
      throw error;
    }
    return { state: "answered" as const, stories: await searchStories(question, language) };
  },
});
