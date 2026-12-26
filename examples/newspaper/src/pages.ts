import { notFound } from "@tanstack/react-router";
import { getCookie, getRequestHeader, setCookie } from "@tanstack/react-start/server";
import { field, query, refused } from "pakshi";

import { formatDay, formatTime, formatWeekday } from "./dates";
import { languages } from "./languages";
import { sections } from "./sections";
import { site } from "./site";
import {
  arrangeFront,
  readNext,
  searchStories,
  storiesOfAuthor,
  storiesOfSection,
  storiesOfTopic,
  toTeaser,
} from "./stories";

const entryPage = { slug: field.text() };
const listPage = { ...entryPage, after: field.text({ optional: true }) };

/** The red line, in French until the editor wrote it in the reader's language. */
async function readAlert() {
  const alert = await site.data.alert.get({ fallback: true, include: { story: true } });
  const { text, language } = alert.text ? alert : await site.data.alert.get({ language: "fr" });
  return alert.shown && text ? { text, language, slug: alert.story?.slug } : null;
}

export const openEdition = query(async () => ({
  alert: await readAlert(),
  today: formatWeekday(site.now(), site.language),
  photos: getCookie("photos") ?? (getRequestHeader("Save-Data") === "on" ? "off" : "on"),
}));

export const openFront = query(async () => {
  const { language } = site;
  setCookie("edition", language, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
  return arrangeFront(language);
});

export const openStory = query({
  input: entryPage,
  run: async ({ input }) => {
    const story = await site.data.stories.get(input, {
      fallback: true,
      include: { authors: true, topics: true, others: true },
    });
    if (!story) return notFound();
    const { language } = site;
    const { body, seo, photoCredit, photoCaption, publishedAt, corrections } = story;
    return {
      ...toTeaser(story, language),
      body,
      seo,
      photoCredit,
      photoCaption,
      inBothLanguages: story.languages.length === languages.length,
      authors: story.authors.map(({ id, name, slug }) => ({ id, name, slug })),
      topics: story.topics.map(({ id, name, slug }) => ({ id, name, slug })),
      corrections: corrections.map(({ id, at, text }) => ({
        id,
        text,
        when: `${formatDay(at, language)}, ${formatTime(at, language)}`,
      })),
      changedAt: new Date(
        Math.max(Number(publishedAt), ...corrections.map(({ at }) => Number(at))),
      ).toISOString(),
      next: await readNext(story, story.others),
    };
  },
});

export const openSection = query({
  input: listPage,
  run: async ({ input: { slug, after } }) => {
    const section = sections.find((one) => one.slug === slug);
    if (!section) return notFound();
    return { section, ...(await storiesOfSection(section.names.fr, after)) };
  },
});

export const openTopic = query({
  input: listPage,
  run: async ({ input: { slug, after } }) => {
    const topic = await site.data.topics.get({ slug }, { fallback: true });
    if (!topic) return notFound();
    const { id, name, intro } = topic;
    return { name, intro, ...(await storiesOfTopic(id, after)) };
  },
});

export const openAuthor = query({
  input: listPage,
  run: async ({ input: { slug, after } }) => {
    const author = await site.data.authors.get({ slug }, { fallback: true });
    if (!author) return notFound();
    const { id, name, role, bio, portrait } = author;
    return { name, role, bio, portrait, ...(await storiesOfAuthor(id, after)) };
  },
});

export const listTopics = query(async () => {
  const topics = await site.data.topics.all({ fallback: true, orderBy: { name: "asc" } });
  return topics.map(({ id, name, slug, intro }) => ({ id, name, slug, text: intro }));
});

export const listAuthors = query(async () => {
  const authors = await site.data.authors.all({ fallback: true, orderBy: { name: "asc" } });
  return authors.map(({ id, name, slug, role }) => ({ id, name, slug, text: role }));
});

export const search = query({
  input: { question: field.text({ optional: true, maxLength: 200 }) },
  run: async ({ input: { question } }) => {
    if (!question) return { state: "empty" as const, stories: [] };
    try {
      await site.rateLimit("search", { times: 30, per: "minute" });
    } catch (error) {
      if (refused(error, "too_many")) return { state: "wait" as const, stories: [] };
      throw error;
    }
    return { state: "answered" as const, stories: await searchStories(question) };
  },
});
