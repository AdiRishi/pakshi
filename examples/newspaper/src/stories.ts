import type { RecordOf } from "pakshi";

import { formatDay, formatTime } from "./dates";
import { type Language, languages, type TextLanguage } from "./languages";
import type { SectionName } from "./sections";
import { site } from "./site";

type Story = RecordOf<typeof site.data.stories>;

/** Every story is in each edition, translated where there is a translation. */
const newestIn = (edition: Language) =>
  ({ language: edition, fallback: true, orderBy: { publishedAt: "desc" } }) as const;

/** What the text is written in. Columns in Creole belong to the French edition. */
const writtenIn = ({ language, textLanguage }: Story): TextLanguage =>
  language === "fr" && textLanguage === "Kreol morisien" ? "mfe" : language;

/** What a list shows of a story. Its text stays on the server. */
export function toTeaser(story: Story, edition: Language) {
  const { id, title, url, standfirst, section, photo, publishedAt } = story;
  return {
    id,
    title,
    url,
    standfirst,
    section,
    photo,
    language: writtenIn(story),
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
  const { items, nextCursor } = await page;
  return { stories: items.map((story) => toTeaser(story, edition)), older: nextCursor };
}

const pageOf = (edition: Language, after: string | null = null) => ({
  ...newestIn(edition),
  limit: 20,
  cursor: after,
});

export const storiesOfSection = (section: SectionName, after?: string | null) =>
  toPage(
    site.data.stories.list({ ...pageOf(site.language, after), where: { section } }),
    site.language,
  );

export const storiesOfTopic = (id: string, after: string | null) =>
  toPage(
    site.data.stories.list({
      ...pageOf(site.language, after),
      where: { topicIds: { has: id } },
    }),
    site.language,
  );

export const storiesOfAuthor = (id: string, after: string | null) =>
  toPage(
    site.data.stories.list({
      ...pageOf(site.language, after),
      where: { authorIds: { has: id } },
    }),
    site.language,
  );

export const newestStories = (edition: Language) =>
  toPage(site.system.data.stories.list(pageOf(edition)), edition);

/** Five main stories and the ten newest. If the editor left a place empty, the next story moves up. */
export async function arrangeFront(edition: Language) {
  const [{ lead, seconds }, newest] = await Promise.all([
    site.system.data.front.get({
      language: edition,
      fallback: true,
      include: { lead: true, seconds: true },
    }),
    newestStories(edition),
  ]);
  const chosen = [...(lead ? [lead] : []), ...seconds];
  const inOrder = [...chosen.map((story) => toTeaser(story, edition)), ...newest.stories];
  const stories = [...new Map(inOrder.map((story) => [story.id, story])).values()];
  return { main: stories.slice(0, 5), newest: stories.slice(5, 15) };
}

/** Three stories: those that staff chose, then the newest of the same topics, then of the section. */
export async function readNext(story: Story, chosen: readonly Story[]) {
  const edition = site.language;
  const missing = Math.max(0, 3 - chosen.length);
  const pages = missing
    ? await Promise.all([
        ...(story.topicIds ?? []).map((id) =>
          site.data.stories.list({
            ...newestIn(edition),
            where: { topicIds: { has: id } },
            limit: 4,
          }),
        ),
        site.data.stories.list({
          ...newestIn(edition),
          where: { section: story.section },
          limit: 7,
        }),
      ])
    : [];
  const fitting = new Map(pages.flatMap(({ items }) => items).map((other) => [other.id, other]));
  for (const { id } of [story, ...chosen]) fitting.delete(id);
  const more = [...fitting.values()].slice(0, missing);
  return [...chosen, ...more].map((other) => toTeaser(other, edition));
}

/** Each story with the sentences that answer, or its standfirst if the reader sees another language. */
export async function searchStories(question: string) {
  const found = await site.search.find(question, {
    mode: "hybrid",
    language: languages,
    limit: 20,
  });
  const ids = found.map(({ entry }) => entry.id);
  const stories = await site.data.stories.all({ fallback: true, where: { id: { in: ids } } });
  const byId = new Map(stories.map((story) => [story.id, story]));
  return found.flatMap(({ entry, language, passage }) => {
    const story = byId.get(entry.id);
    if (!story) return [];
    const canQuote = language === story.language && passage.field !== "title";
    return [
      {
        ...toTeaser(story, site.language),
        passage: (canQuote && passage.text) || story.standfirst,
      },
    ];
  });
}
