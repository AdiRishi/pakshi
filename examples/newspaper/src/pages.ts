import { notFound } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { getCookie, getRequestHeader, setCookie } from "@tanstack/react-start/server";
import { refused } from "pakshi";
import { z } from "zod";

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

const edition = z.object({ language: z.enum(languages) });
const entryPage = edition.extend({ slug: z.string() });
const listPage = entryPage.extend({ after: z.string().optional() });

const readAuthors = (language: Language, ids: readonly string[]) =>
  site.data.authors.list({ language, where: { id: { in: ids } }, limit: 100 });

const readTopics = (language: Language, ids: readonly string[]) =>
  site.data.topics.list({ language, where: { id: { in: ids } }, limit: 100 });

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

export const openEdition = createServerFn()
  .validator(edition)
  .handler(async ({ data: { language } }) => ({
    alert: await readAlert(language),
    today: formatWeekday(site.now(), language),
    photos: getCookie("photos") ?? (getRequestHeader("Save-Data") === "on" ? "off" : "on"),
  }));

export const openFront = createServerFn()
  .validator(edition)
  .handler(async ({ data: { language } }) => {
    setCookie("edition", language, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
    return arrangeFront(language);
  });

export const openStory = createServerFn()
  .validator(entryPage)
  .handler(async ({ data: { language, slug } }) => {
    const story = await openEntry(slug, language, (key, from) =>
      site.data.stories.get(key, { language: from }),
    );
    const { body, seo, photoCredit, photoCaption, publishedAt } = story;
    const corrections = story.corrections ?? [];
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
  });

export const openSection = createServerFn()
  .validator(listPage)
  .handler(async ({ data: { language, slug, after } }) => {
    const section = sections.find((one) => one.slug === slug);
    if (!section) throw notFound();
    return { section, ...(await storiesOfSection(section.names.fr, language, after)) };
  });

export const openTopic = createServerFn()
  .validator(listPage)
  .handler(async ({ data: { language, slug, after } }) => {
    const { id, name, intro, seo } = await openEntry(slug, language, (key, from) =>
      site.data.topics.get(key, { language: from }),
    );
    return { name, intro, seo, ...(await storiesOfTopic(id, language, after)) };
  });

export const openAuthor = createServerFn()
  .validator(listPage)
  .handler(async ({ data: { language, slug, after } }) => {
    const { id, name, role, bio, portrait, seo } = await openEntry(slug, language, (key, from) =>
      site.data.authors.get(key, { language: from }),
    );
    return { name, role, bio, portrait, seo, ...(await storiesOfAuthor(id, language, after)) };
  });

export const listTopics = createServerFn()
  .validator(edition)
  .handler(async ({ data: { language } }) => {
    const { items } = await site.data.topics.list({
      language: "fr",
      orderBy: { name: "asc" },
      limit: 100,
    });
    const topics = await translate(items, language, readTopics);
    return topics.map(({ id, name, slug, intro }) => ({ id, name, slug, text: intro }));
  });

export const listAuthors = createServerFn()
  .validator(edition)
  .handler(async ({ data: { language } }) => {
    const { items } = await site.data.authors.list({
      language: "fr",
      orderBy: { name: "asc" },
      limit: 100,
    });
    const authors = await translate(items, language, readAuthors);
    return authors.map(({ id, name, slug, role }) => ({ id, name, slug, text: role }));
  });

export const search = createServerFn()
  .validator(edition.extend({ question: z.string().trim().max(200) }))
  .handler(async ({ data: { language, question } }) => {
    if (!question) return { state: "empty" as const, stories: [] };
    try {
      await site.rateLimit("search", { times: 30, per: "minute" });
    } catch (error) {
      if (refused(error, "too_many")) return { state: "wait" as const, stories: [] };
      throw error;
    }
    return { state: "answered" as const, stories: await searchStories(question, language) };
  });
