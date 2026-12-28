import {
  Empty,
  LinkList,
  Loaded,
  Mark,
  Page,
  PageTabs,
  Section,
  TextLink,
  useFormat,
  type LinkRow,
} from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";

import { ask, type Answer } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { usePageNames } from "../shell/menu.tsx";
import { useSite, useSiteLanguageName } from "../shell/site.ts";
import { besideMark } from "./beside-mark.tsx";
import { words } from "./translations-words.ts";
import { useListWords } from "./use-list-words.ts";

const route = getRouteApi("/studio/translations");

type Found = Answer<"content.translations">[number];
type Missing = Found["missing"]["items"][number];
type Changed = Found["changed"]["items"][number];

/** What visitors can't read yet in one language, with the way to where somebody translates it. */
export function TranslationsPage() {
  const text = useWords(words);
  const names = usePageNames();
  const { languages } = useSite();
  const languageName = useSiteLanguageName();
  const search = route.useSearch();
  const language = languages.find((one) => one === search.language) ?? languages[1] ?? languages[0];
  const query = useQuery(ask("content.translations", { language }));
  const name = languageName(language);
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
        <Loaded from={query}>
          {(found) =>
            found.length ? (
              <Work found={found} language={language} />
            ) : (
              <Empty title={text.isDone(name)}>{text.isDoneWhy}</Empty>
            )
          }
        </Loaded>
      </div>
    </Page>
  );
}

interface WorkProps {
  found: readonly Found[];
  language: string;
}

/** Corrections first, because visitors read the older text meanwhile. */
function Work({ found, language }: WorkProps) {
  const text = useWords(words);
  const { number } = useFormat();
  const { collections } = useSite();
  const { missingRow, changedRow } = useRows(language);
  const all = found.flatMap((one) => {
    const collection = collections.find(({ name }) => name === one.collection);
    return collection ? [{ ...one, ...collection }] : [];
  });
  const isSingle = ({ made }: (typeof all)[number]) => made === "single";
  const linkToAll = (name: string, which: "missing" | "changed") => (
    <Link
      to="/content/$collection"
      params={{ collection: name }}
      search={{ list: `${which} ${language}` }}
    />
  );
  const changed = all.filter((one) => one.changed.total > 0);
  const singles = all.filter((one) => isSingle(one) && one.missing.total > 0);
  const lists = all.filter((one) => !isSingle(one) && one.missing.total > 0);
  const cut = changed.filter((one) => one.changed.total > one.changed.items.length);
  return (
    <>
      {changed.length > 0 && (
        <Section title={text.changed} description={text.changedWhy}>
          <LinkList
            label={text.changed}
            rows={changed.flatMap((one) =>
              one.changed.items.map((entry) => changedRow(one, isSingle(one), entry)),
            )}
          />
          {cut.map((one) => (
            <p key={one.name}>
              <TextLink link={linkToAll(one.name, "changed")}>
                {text.showAllIn(number(one.changed.total), one.label)}
              </TextLink>
            </p>
          ))}
        </Section>
      )}
      {singles.length > 0 && (
        <Section title={text.pages}>
          <LinkList
            label={text.pages}
            rows={singles.flatMap((one) =>
              one.missing.items.map((entry) => missingRow(one, true, entry)),
            )}
          />
        </Section>
      )}
      {lists.map((one) => (
        <Section
          key={one.name}
          title={one.label}
          action={
            one.missing.total > one.missing.items.length
              ? {
                  label: text.showAll(number(one.missing.total)),
                  about: one.label,
                  link: linkToAll(one.name, "missing"),
                }
              : undefined
          }
        >
          <LinkList
            label={one.label}
            rows={one.missing.items.map((entry) => missingRow(one, false, entry))}
          />
        </Section>
      ))}
    </>
  );
}

interface Named {
  readonly name: string;
  readonly label: string;
}

/** Gives a function for each kind of line, with what already happens to it. */
function useRows(language: string) {
  const text = useWords(words);
  const { untitled, byCode } = useListWords("");
  const { momentInside } = useFormat();
  const languageName = useSiteLanguageName();
  const planOf = ({ scheduled }: Changed) =>
    scheduled?.languages.includes(language) ? scheduled : undefined;
  const isAsked = ({ review }: Changed) =>
    review?.kind === "asked" && review.languages.includes(language);

  const stands = (entry: Missing) => {
    if (planOf(entry)) return <Mark tone="waiting">{text.scheduled}</Mark>;
    if (isAsked(entry)) return <Mark tone="waiting">{text.isAsked}</Mark>;
    if (entry.unfinished) return <Mark>{text.lacks(entry.unfinished)}</Mark>;
    if (entry.lacking.includes(language)) return <Mark tone="waiting">{text.isPartly}</Mark>;
    return <Mark tone="waiting">{text.isReady}</Mark>;
  };
  const othersOf = (entry: Changed) =>
    entry.published.map((one) => one.language).filter((one) => one !== language);
  const planText = (entry: Changed) => {
    const plan = planOf(entry);
    return plan ? [(plan.isOld ? text.isPlannedOld : text.isPlanned)(momentInside(plan.at))] : [];
  };
  const row = (
    { name, label }: Named,
    isSingle: boolean,
    entry: Changed,
    rest: Pick<LinkRow, "detail" | "end">,
  ): LinkRow => ({
    id: `${name} ${entry.id}`,
    label: isSingle ? label : entry.title || untitled,
    ...rest,
    link: (
      <Link
        to="/content/$collection/$id"
        params={{ collection: name, id: entry.id }}
        search={{ language, beside: othersOf(entry)[0] }}
      />
    ),
  });
  return {
    missingRow: (collection: Named, isSingle: boolean, entry: Missing) =>
      row(
        collection,
        isSingle,
        entry,
        besideMark(
          stands(entry),
          [text.onlineIn(othersOf(entry).map(languageName)), ...planText(entry)].join(". "),
        ),
      ),
    changedRow: (collection: Named, isSingle: boolean, entry: Changed) =>
      row(collection, isSingle, entry, {
        detail: [
          ...(isSingle ? [] : [collection.label]),
          text.changedBy(momentInside(entry.updatedAt), entry.updatedBy ?? byCode),
          ...planText(entry),
        ].join(". "),
        end: isAsked(entry) && <Mark tone="waiting">{text.isAsked}</Mark>,
      }),
  };
}
