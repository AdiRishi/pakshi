import { isSameEverywhere } from "@repo/definition";
import {
  Empty,
  Failed,
  LinkList,
  Loading,
  Mark,
  Page,
  PageTabs,
  Section,
  useFormat,
  type LinkRow,
} from "@repo/ui";
import { useQueries } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";

import { ask, type Answer } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { usePageNames } from "../shell/menu.tsx";
import { useSite, useSiteLanguageName, type Collection } from "../shell/site.ts";
import { words } from "./translations-words.ts";
import { useListWords } from "./use-list-words.ts";

const route = getRouteApi("/studio/translations");
/** The whole list is one press away. */
const most = 10;

type Row = Answer<"content.list">["items"][number];
interface Found {
  readonly collection: Collection;
  readonly rows: readonly Row[];
  readonly total: number;
}

/** What visitors can't read yet in one language, with the way to where somebody translates it. */
export function TranslationsPage() {
  const text = useWords(words);
  const names = usePageNames();
  const { languages } = useSite();
  const languageName = useSiteLanguageName();
  const search = route.useSearch();
  const language = languages.find((one) => one === search.language) ?? languages[1] ?? languages[0];
  const { found, error, retry } = useMissingIn(language);
  const name = languageName(language);
  const singles = found?.filter(({ collection }) => collection.made === "single") ?? [];
  const lists = found?.filter(({ collection }) => collection.made === "content") ?? [];
  return (
    <Page
      title={names.translations}
      facts={text.why(name)}
      tabs={
        <PageTabs
          label={text.languages}
          links={languages.map((one) => ({
            label: languageName(one),
            link: (
              <Link
                to="/translations"
                search={{ language: one }}
                aria-current={one === language ? "page" : undefined}
              />
            ),
          }))}
        />
      }
    >
      <div className="grid max-w-3xl grid-cols-[minmax(0,1fr)] gap-4">
        {error ? (
          <Failed error={error} onRetry={retry} />
        ) : !found ? (
          <Loading />
        ) : !found.length ? (
          <Empty title={text.isDone(name)}>{text.isDoneWhy}</Empty>
        ) : (
          <>
            {singles.length > 0 && (
              <Missing title={text.pages} language={language} found={singles} />
            )}
            {lists.map((one) => (
              <Missing
                key={one.collection.name}
                title={one.collection.label}
                language={language}
                found={[one]}
              />
            ))}
          </>
        )}
      </div>
    </Page>
  );
}

/** The content of the site that visitors read in another language only. */
function useMissingIn(language: string) {
  const { collections } = useSite();
  const translated = collections.filter(
    (one) => (one.made === "content" || one.made === "single") && !isSameEverywhere(one),
  );
  const queries = useQueries({
    queries: translated.map(({ name }) =>
      ask("content.list", {
        collection: name,
        language,
        show: { missingIn: language },
        search: null,
        where: {},
        orderBy: [],
        limit: most,
        cursor: null,
        total: true,
      }),
    ),
  });
  const found = translated.flatMap((collection, at): readonly Found[] => {
    const data = queries[at]?.data;
    return data?.items.length
      ? [{ collection, rows: data.items, total: data.total ?? data.items.length }]
      : [];
  });
  return {
    found: queries.every(({ data }) => data) ? found : undefined,
    error: queries.find((query) => query.error && !query.data)?.error ?? null,
    retry: async () => {
      await Promise.all(queries.map((query) => query.refetch()));
    },
  };
}

interface MissingProps {
  title: string;
  language: string;
  found: readonly Found[];
}

function Missing({ title, language, found }: MissingProps) {
  const text = useWords(words);
  const { number } = useFormat();
  const rowOf = useRow(language);
  const [first] = found;
  const more = found.length === 1 && first && first.total > first.rows.length ? first : undefined;
  return (
    <Section
      title={title}
      action={
        more && {
          label: text.showAll(number(more.total)),
          about: title,
          link: (
            <Link
              to="/content/$collection"
              params={{ collection: more.collection.name }}
              search={{ list: `missing ${language}` }}
            />
          ),
        }
      }
    >
      <LinkList
        label={title}
        rows={found.flatMap(({ collection, rows }) => rows.map((row) => rowOf(collection, row)))}
      />
    </Section>
  );
}

/** Gives a function for one line, with what already happens to the translation. */
function useRow(language: string) {
  const text = useWords(words);
  const { untitled } = useListWords("");
  const { momentInside } = useFormat();
  const languageName = useSiteLanguageName();
  return (collection: Collection, row: Row): LinkRow => {
    const { id, title, published, scheduled, review, lacking } = row;
    const others = published.map((one) => one.language).filter((one) => one !== language);
    const plan = scheduled?.languages.includes(language) ? scheduled : undefined;
    const said = plan
      ? text.scheduled
      : review?.kind === "asked" && review.languages.includes(language)
        ? text.isAsked
        : lacking.includes(language)
          ? text.isPartly
          : text.notOnline;
    return {
      id: `${collection.name} ${id}`,
      label: collection.made === "single" ? collection.label : title || untitled,
      detail: [
        text.onlineIn(others.map(languageName)),
        ...(plan ? [text.isPlanned(momentInside(plan.at))] : []),
      ].join(". "),
      end: <Mark tone={said === text.notOnline ? "neutral" : "waiting"}>{said}</Mark>,
      link: (
        <Link
          to="/content/$collection/$id"
          params={{ collection: collection.name, id }}
          search={{ language, beside: others[0] }}
        />
      ),
    };
  };
}
