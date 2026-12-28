import { Button, LinkList, Loaded, Page, Section, useFormat, type LinkRow } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";

import { ask, type Answer } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { useNewOne, usePageContext, usePageNames } from "../shell/menu.tsx";
import { useSite, useSiteLanguageName, type Collection } from "../shell/site.ts";
import { besideMark } from "./beside-mark.tsx";
import { words } from "./overview-words.ts";
import { EntryMark } from "./state.tsx";
import { useEditorWords } from "./use-list-words.ts";

type Overview = Answer<"content.overview">;
type Waiting = Overview["waiting"][number];

/** All content of the website: what visitors don't see yet, and where each part of it stands. */
export function OverviewPage() {
  const names = usePageNames();
  const text = useWords(words);
  const { opens } = usePageContext();
  const query = useQuery(ask("content.overview", {}));
  return (
    <Page title={names.content}>
      <Loaded from={query}>
        {({ singles, lists, waiting }) => (
          <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-2">
            <div className="lg:col-span-2">
              <Section
                title={text.waiting}
                description={text.waitingWhy}
                action={
                  opens("translations")
                    ? { label: names.translations, link: <Link to="/translations" /> }
                    : undefined
                }
              >
                {waiting.length ? <WaitingList entries={waiting} /> : <p>{text.noneWaiting}</p>}
              </Section>
            </div>
            {singles.length > 0 && <Singles singles={singles} />}
            {lists.length > 0 && <Lists lists={lists} />}
          </div>
        )}
      </Loaded>
    </Page>
  );
}

function useCollections() {
  const { collections } = useSite();
  return (name: string): Collection | undefined => collections.find((one) => one.name === name);
}

function WaitingList({ entries }: { entries: readonly Waiting[] }) {
  const text = useWords(words);
  const { untitled, byCode } = useEditorWords("");
  const { momentInside } = useFormat();
  const languageName = useSiteLanguageName();
  const collectionOf = useCollections();
  const rows = entries.flatMap((entry): readonly LinkRow[] => {
    const { collection: name, id, title, rewritten, scheduled, review, updatedAt } = entry;
    const collection = collectionOf(name);
    if (!collection) return [];
    const isSingle = collection.made === "single";
    // Where somebody has to look, if it isn't in all of them.
    const languages =
      review?.kind === "asked" ? review.languages : (scheduled?.languages ?? rewritten);
    return [
      {
        id: `${name} ${id}`,
        label: isSingle ? collection.label : title || untitled,
        ...besideMark(
          <EntryMark state={entry} collection={name} />,
          [
            ...(isSingle ? [] : [collection.label]),
            ...(languages.length ? [text.languages(languages.map(languageName))] : []),
            text.changed(momentInside(updatedAt), entry.updatedBy ?? byCode),
          ].join(". "),
        ),
        link: (
          <Link
            to="/content/$collection/$id"
            params={{ collection: name, id }}
            search={{ language: languages[0] }}
          />
        ),
      },
    ];
  });
  return <LinkList label={text.waiting} rows={rows} />;
}

function Singles({ singles }: Pick<Overview, "singles">) {
  const text = useWords(words);
  const { byCode } = useEditorWords("");
  const { momentInside } = useFormat();
  const collectionOf = useCollections();
  return (
    <Section title={text.pages}>
      <LinkList
        label={text.pages}
        rows={singles.map(({ collection, entry }) => ({
          id: collection,
          label: collectionOf(collection)?.label ?? collection,
          detail: entry
            ? text.changed(momentInside(entry.updatedAt), entry.updatedBy ?? byCode)
            : text.neverSaved,
          end: <EntryMark state={entry} collection={collection} />,
          link: <Link to="/content/$collection" params={{ collection }} />,
        }))}
      />
    </Section>
  );
}

function Lists({ lists }: Pick<Overview, "lists">) {
  const text = useWords(words);
  const { number } = useFormat();
  const collectionOf = useCollections();
  const newOne = useNewOne();
  return (
    <Section title={text.lists}>
      <LinkList
        label={text.lists}
        rows={lists.map(({ collection: name, online, drafts, changed, review, scheduled }) => {
          const collection = collectionOf(name);
          const counts = [
            ...(online ? [text.online(number(online))] : []),
            ...(drafts ? [text.drafts(drafts, number(drafts))] : []),
            ...(changed ? [text.changes(number(changed))] : []),
            ...(review ? [text.review(number(review))] : []),
            ...(scheduled ? [text.scheduled(number(scheduled))] : []),
          ];
          return {
            id: name,
            label: collection?.label ?? name,
            detail: counts.length ? counts.join(", ") : text.nothing,
            link: <Link to="/content/$collection" params={{ collection: name }} />,
            button: collection?.can.create && (
              <Button
                variant="quiet"
                isIconOnly
                label={newOne(collection)}
                icon={<Plus aria-hidden />}
                link={
                  <Link
                    to="/content/$collection/$id"
                    params={() => ({ collection: name, id: crypto.randomUUID() })}
                    search={{ isNew: true }}
                  />
                }
              />
            ),
          };
        })}
      />
    </Section>
  );
}
