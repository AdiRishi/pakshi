import { notFound } from "@tanstack/react-router";
import { type RecordOf, refused } from "pakshi";

import { formatDay, formatTime } from "./dates";
import { readChosen, shownIn, translate, writtenIn } from "./editions";
import { type Language, languages } from "./languages";
import type { SectionName } from "./sections";
import { site } from "./site";

export type Story = RecordOf<typeof site.data.stories>;

const newestFirst = { language: "fr", orderBy: { publishedAt: "desc" } } as const;

export const readStories = (language: Language, ids: readonly string[]) =>
  site.data.stories.list({ language, where: { id: { in: ids } }, limit: 100 });

/** What a list shows of a story. Its text stays on the server. */
export function toTeaser(story: Story, edition: Language) {
  const { id, title, slug, standfirst, section, photo, publishedAt } = story;
  return {
    id,
    title,
    slug,
    standfirst,
    section,
    photo,
    language: writtenIn(story, edition),
    day: formatDay(publishedAt, edition),
    time: formatTime(publishedAt, edition),
    publishedAt: publishedAt.toISOString(),
  };
}

export type Teaser = ReturnType<typeof toTeaser>;

interface Page {
  readonly items: readonly Story[];
  readonly nextCursor: string | null;
}

async function toPage(page: Promise<Page>, edition: Language) {
  const { items, nextCursor } = await page.catch((error) => {
    // Anybody can write a cursor into the address.
    if (refused(error, "invalid")) throw notFound();
    throw error;
  });
  const stories = await translate(items, edition, readStories);
  return { stories: stories.map((story) => toTeaser(story, edition)), older: nextCursor };
}

const pageOf = (after: string | undefined) => ({
  ...newestFirst,
  limit: 20,
  cursor: after ?? null,
});

export const storiesOfSection = (section: SectionName, edition: Language, after?: string) =>
  toPage(site.data.stories.list({ ...pageOf(after), where: { section } }), edition);

export const storiesOfTopic = (id: string, edition: Language, after?: string) =>
  toPage(site.data.stories.list({ ...pageOf(after), where: { topicIds: { has: id } } }), edition);

export const storiesOfAuthor = (id: string, edition: Language, after?: string) =>
  toPage(site.data.stories.list({ ...pageOf(after), where: { authorIds: { has: id } } }), edition);

export const newestStories = (edition: Language) =>
  toPage(site.data.stories.list(pageOf(undefined)), edition);

/** Five main stories and the ten newest. If the editor left a place empty, the next story moves up. */
export async function arrangeFront(edition: Language) {
  const { leadId, secondIds, seo } = await site.data.front.get({ language: edition });
  const placed = [leadId, ...(secondIds ?? [])].filter((id) => id !== null);
  const [chosen, newest] = await Promise.all([
    readChosen(placed, edition, readStories),
    newestStories(edition),
  ]);
  const inOrder = [...chosen.map((story) => toTeaser(story, edition)), ...newest.stories];
  const stories = [...new Map(inOrder.map((story) => [story.id, story])).values()];
  return { seo, main: stories.slice(0, 5), newest: stories.slice(5, 15) };
}

/** Three stories: those that staff chose, then the newest of the same topics, then of the section. */
export async function readNext(story: Story, edition: Language) {
  const chosen = await readChosen(story.otherIds ?? [], edition, readStories);
  const missing = Math.max(0, 3 - chosen.length);
  const pages = missing
    ? await Promise.all([
        ...(story.topicIds ?? []).map((id) =>
          site.data.stories.list({ ...newestFirst, where: { topicIds: { has: id } }, limit: 4 }),
        ),
        site.data.stories.list({ ...newestFirst, where: { section: story.section }, limit: 7 }),
      ])
    : [];
  const fitting = new Map(pages.flatMap(({ items }) => items).map((other) => [other.id, other]));
  for (const { id } of [story, ...chosen]) fitting.delete(id);
  const more = await translate([...fitting.values()].slice(0, missing), edition, readStories);
  return [...chosen, ...more].map((other) => toTeaser(other, edition));
}

/** Each story with the sentences that answer, or its standfirst if the reader sees another language. */
export async function searchStories(question: string, edition: Language) {
  const found = await site.search.find(question, { language: languages, limit: 20 });
  const results = new Map(found.map((result) => [result.entry.id, result]));
  const stories = await readChosen([...results.keys()], edition, readStories);
  return stories.map((story) => {
    const { language, passage } = results.get(story.id) ?? {};
    const canQuote = language === shownIn(story, edition) && passage?.field !== "title";
    return {
      ...toTeaser(story, edition),
      passage: (canQuote && passage?.text) || story.standfirst,
    };
  });
}
