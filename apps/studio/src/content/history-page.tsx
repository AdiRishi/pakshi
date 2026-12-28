import { isSameEverywhere } from "@repo/definition";
import { dayOf } from "@repo/definition/values";
import { StaffRefusal } from "@repo/staff-client";
import {
  Button,
  Failed,
  LinkList,
  Loading,
  Mark,
  Notice,
  Page,
  SelectField,
  toast,
  useFormat,
  type LinkRow,
  type Tone,
} from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { LeaveGuard } from "../components/leave-guard.tsx";
import type { Titles } from "../fields/describe.ts";
import type { Values } from "../fields/values.ts";
import { timeZoneName } from "../format/clock.ts";
import { useWords } from "../i18n/words.ts";
import { useWhileHere } from "../lists/use-while-here.ts";
import { NotFound } from "../shell/not-found.tsx";
import {
  useClock,
  useCollection,
  useSite,
  useSiteLanguageName,
  type Collection,
} from "../shell/site.ts";
import { openEntryQuery } from "./data.ts";
import { changedKeys, Differences } from "./differences.tsx";
import { DraftClashes, DraftNotices, News } from "./draft-notices.tsx";
import { flatten, partsOf, shared, type Opened } from "./draft.ts";
import { words } from "./history-words.ts";
import { placeOf, type Version } from "./online.ts";
import type { Which } from "./routes.tsx";
import { EntryMark } from "./state.tsx";
import { useDecision } from "./use-decision.tsx";
import { useEntry } from "./use-entry.ts";
import { useEditorWords } from "./use-list-words.ts";
import { usePlanned, versionQuery, versionsQuery } from "./use-online.ts";
import { NotSaved } from "./use-publish.ts";

const route = getRouteApi("/studio/content/$collection/$id/history");

interface HistoryPageProps {
  collection: string;
  id: string;
}

/** What an entry said, says and will say, and the way back to any of it. */
export function HistoryPage({ collection: name, id }: HistoryPageProps) {
  const text = useWords(words);
  const collection = useCollection(name);
  const query = useQuery({ ...openEntryQuery(name, id), enabled: collection !== undefined });
  const isGone = query.error instanceof StaffRefusal && query.error.code === "not_found";
  if (!collection || (collection.made !== "content" && collection.made !== "single") || isGone)
    return <NotFound />;
  if (query.data) return <History collection={collection} id={id} opened={query.data} />;
  return (
    <Page title={text.history}>
      {query.error ? (
        <Failed
          error={query.error}
          onRetry={async () => {
            await query.refetch();
          }}
        />
      ) : (
        <Loading />
      )}
    </Page>
  );
}

/** What one of them says, by `keyFor`. */
interface Said {
  readonly values: Values;
  readonly titles: Titles;
}

interface HistoryProps {
  collection: Collection;
  id: string;
  opened: Opened;
}

function History({ collection, id, opened }: HistoryProps) {
  const text = useWords(words);
  const { publish, askReview, byCode, dontPublish, staysDraft } = useEditorWords(collection.name);
  const { moment, day } = useFormat();
  const clock = useClock();
  const { languages } = useSite();
  const languageName = useSiteLanguageName();
  const navigate = route.useNavigate();
  const search = route.useSearch();
  const whileHere = useWhileHere();
  const show = (next: typeof search) => whileHere(() => navigate({ search: next, replace: true }));
  const { name, fields, can } = collection;
  const hasLanguages = languages.length > 1 && !isSameEverywhere(collection);
  const language = languages.find((one) => one === search.language) ?? languages[0];
  const open = useEntry({ collection, id, opened, isNew: false, language });
  const { entry, draft, state, now, titles, title, online, complete, runStep, changed } = open;
  const planned = usePlanned(entry, fields, state);
  const { data: versions = [], error, refetch } = useQuery(versionsQuery(entry, state?.revision));
  const [showsNews, setShowsNews] = useState(false);
  const { decide, question } = useDecision({
    collection,
    open,
    language,
    onStep: async (step) => {
      try {
        await runStep(step);
        return true;
      } catch (problem) {
        if (problem instanceof NotSaved) return false;
        throw problem;
      }
    },
    onSeeNews: () => setShowsNews(true),
  });

  const isOnline = state?.published.some((one) => one.language === language) ?? false;
  const plan = state?.scheduled;
  const isPlanned = plan?.languages.includes(language) ?? false;
  const placeIn = (version: Version) => placeOf(version, versions, language, isOnline);
  const review = state?.review?.kind === "asked" ? state.review : undefined;
  const hasChanged = changed.some((one) => one.language === shared || one.language === language);

  const known: readonly Which[] = [
    "draft",
    ...(isPlanned ? (["planned"] as const) : []),
    ...versions.map(({ number }) => number),
  ];
  // A plan that is over has become a version, or a draft again.
  const chosen = search.version === "planned" && !isPlanned ? undefined : search.version;
  const which = chosen ?? "draft";
  const bases = [...(isOnline ? (["online"] as const) : []), ...known].filter(
    (one) => one !== which,
  );
  const usual =
    typeof which === "number"
      ? "draft"
      : isOnline
        ? "online"
        : bases.find((one) => one !== "draft");
  const against = bases.find((one) => one === search.against) ?? usual;

  const nameOf = (one: Which) =>
    typeof one === "number"
      ? text.version(one)
      : { draft: text.draft, planned: text.scheduled, online: text.online }[one];
  const asDraft: Said = { values: now, titles };
  const old = useSaid(entry, fields, which);
  const other = useSaid(entry, fields, against);
  const saidIn = (one: Which | undefined, version: typeof old) =>
    one === "draft"
      ? asDraft
      : one === "planned"
        ? planned
        : one === "online"
          ? online
          : version.said;
  const says = saidIn(which, old);
  const base = saidIn(against, other);

  const rowOf = (one: Which, detail: string, tone: Tone, state: string): LinkRow => ({
    id: String(one),
    label: nameOf(one),
    detail,
    end: <Mark tone={tone}>{state}</Mark>,
    link: (
      <Link
        to="/content/$collection/$id/history"
        params={entry}
        search={{ language: search.language, version: one }}
        aria-current={one === which ? "true" : undefined}
        activeProps={{}}
        resetScroll={false}
      />
    ),
  });
  const versionRow = (version: Version) => {
    const { number, at, by, wasPlanned, revision } = version;
    const place = placeIn(version);
    const who = !wasPlanned ? (by ?? byCode) : by === null ? text.asPlanned : text.plannedBy(by);
    const asks = review?.revision === revision && [text.reviewAsked(review.by)];
    return rowOf(
      number,
      [moment(at), who, ...(asks || [])].join(", "),
      place.kind === "online" ? "good" : "neutral",
      {
        online: () => text.online,
        offline: () => text.wasOnline,
        draft: () => text.wasDraft,
        elsewhere: () => text.publishedIn(version.languages.map(languageName)),
        replaced: () => ("at" in place ? text.replaced(day(dayOf(place.at, clock.timeZone))) : ""),
      }[place.kind](),
    );
  };
  const rows = [
    ...(state
      ? [
          rowOf(
            "draft",
            [
              moment(state.updatedAt),
              state.updatedBy ?? byCode,
              ...(review?.revision === state.draftRevision ? [text.reviewAsked(review.by)] : []),
            ].join(", "),
            isOnline && !hasChanged ? "neutral" : "waiting",
            !isOnline ? text.isNew : hasChanged ? text.isChanged : text.isSame,
          ),
        ]
      : []),
    ...(plan && isPlanned
      ? [
          rowOf(
            "planned",
            [plan.by ?? byCode, ...(hasLanguages ? plan.languages.map(languageName) : [])].join(
              ", ",
            ),
            "waiting",
            moment(plan.at),
          ),
        ]
      : []),
    ...versions.map(versionRow),
  ];

  /** Only what somebody reads in this language, which has what all languages share in it. */
  const inLanguage = (values: Values): Values =>
    Object.fromEntries(
      Object.entries(values).filter(([key]) => [shared, language].includes(partsOf(key).language)),
    );
  /** The draft on one of the two sides can take a field from the other. */
  const giver = against === "draft" ? says : which === "draft" ? base : undefined;

  async function restore(number: number) {
    await runStep({ kind: "restore", number });
    toast.success(text.isRestored);
    await navigate({ search: { language: search.language, version: "draft" } });
  }
  async function restoreLanguage(from: Values) {
    const keys = changedKeys(fields, complete(from), complete(now));
    for (const key of keys) if (partsOf(key).language === language) draft.putBack(key, from);
    if (!(await draft.save())) return;
    toast.success(text.isRestored);
    await navigate({ search: { language: search.language, version: "draft" } });
  }

  const differing = says ? changedKeys(fields, complete(says.values), complete(now)) : [];
  const differsHere = differing.some((key) => partsOf(key).language === language);
  const { heading, list } = useFocusWhenHidden(chosen);

  return (
    <Page
      title={text.history}
      back={{
        label: title,
        link: (
          <Link
            to="/content/$collection/$id"
            params={entry}
            search={{ language: search.language }}
          />
        ),
      }}
      state={<EntryMark state={state} collection={name} />}
    >
      <div className="grid gap-3 empty:hidden">
        <DraftNotices collection={collection} open={open} onSeeNews={() => setShowsNews(true)} />
        {error && (
          <Failed
            error={error}
            onRetry={async () => {
              await refetch();
            }}
          />
        )}
      </div>
      <DraftClashes collection={collection} open={open} />
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[23rem_minmax(0,1fr)]">
        <div
          ref={list}
          className={`grid-cols-[minmax(0,1fr)] gap-3 ${chosen === undefined ? "grid" : "hidden lg:grid"} [&_li:has([aria-current])]:bg-muted`}
        >
          {hasLanguages && (
            <SelectField
              label={text.language}
              choices={languages.map((value) => ({ value, label: languageName(value) }))}
              value={language}
              onChange={(value) => show({ ...search, language: value ?? undefined })}
            />
          )}
          <LinkList label={text.all} rows={rows} />
          <p className="text-muted-foreground text-pretty">{text.times(timeZoneName(clock))}</p>
        </div>
        <section
          aria-labelledby="history-version"
          className={`gap-4 ${chosen === undefined ? "hidden lg:grid" : "grid"} grid-cols-[minmax(0,1fr)]`}
        >
          <div className="-ms-3 lg:hidden">
            <Button
              variant="quiet"
              icon={<ArrowLeft aria-hidden className="rtl:-scale-x-100" />}
              label={text.all}
              link={
                <Link
                  to="/content/$collection/$id/history"
                  params={entry}
                  search={{ language: search.language }}
                />
              }
            />
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <h2 id="history-version" ref={heading} tabIndex={-1} className="text-lg outline-none">
              {nameOf(which)}
            </h2>
            <div className="w-56">
              {bases.length > 0 && (
                <SelectField
                  label={text.compareWith}
                  choices={bases.map((one) => ({ value: String(one), label: nameOf(one) }))}
                  value={against === undefined ? null : String(against)}
                  onChange={(value) =>
                    show({
                      ...search,
                      version: which,
                      against: bases.find((one) => String(one) === value),
                    })
                  }
                />
              )}
            </div>
            <div className="ms-auto flex flex-wrap gap-2">
              {which === "draft" && can.publish && (
                <>
                  <Button label={text.schedule} onAction={() => decide("schedule")} />
                  {(!isOnline || hasChanged) && (
                    <Button variant="solid" label={publish} onAction={() => decide("publish")} />
                  )}
                </>
              )}
              {which === "draft" &&
                !can.publish &&
                can.change &&
                !review &&
                (!isOnline || hasChanged) && (
                  <Button variant="solid" label={askReview} onAction={() => decide("ask_review")} />
                )}
              {which === "planned" && can.publish && (
                <Button
                  label={dontPublish}
                  onAction={async () => {
                    await runStep({ kind: "unschedule" });
                    toast.success(staysDraft);
                  }}
                />
              )}
              {typeof which === "number" && can.change && says && differing.length > 0 && (
                <>
                  {hasLanguages && differsHere && (
                    <Button
                      label={text.restoreOne(languageName(language))}
                      onAction={() => restoreLanguage(says.values)}
                    />
                  )}
                  <Button
                    variant="solid"
                    label={hasLanguages ? text.restoreAll : text.restore}
                    onAction={() => restore(which)}
                  />
                </>
              )}
            </div>
          </div>
          {which === "planned" && plan?.isOld && <Notice tone="waiting">{text.oldPlan}</Notice>}
          {against === undefined && (
            <p>{hasLanguages ? text.nothingOnline(languageName(language)) : text.noVersion}</p>
          )}
          {old.error || other.error ? (
            <Failed error={old.error ?? other.error ?? new Error()} />
          ) : !says || (against !== undefined && !base) ? (
            <Loading />
          ) : (
            <Comparison
              fields={fields}
              before={inLanguage(complete(base?.values ?? {}))}
              now={inLanguage(complete(says.values))}
              titles={[...says.titles, ...(base?.titles ?? [])]}
              beforeName={against === undefined ? text.online : nameOf(against)}
              nowName={nameOf(which)}
              same={against === "draft" ? text.isDraft : text.noDifference}
              onPutBack={
                giver && can.change ? (key) => draft.putBack(key, giver.values) : undefined
              }
            />
          )}
        </section>
      </div>
      {question}
      {showsNews && (
        <News collection={collection} open={open} onClose={() => setShowsNews(false)} />
      )}
      <LeaveGuard isUnsaved={async () => !(await draft.save())} warns={draft.isUnsaved} />
    </Page>
  );
}

/** What an earlier version said. Nothing for the others, which the page has already. */
function useSaid(
  entry: { collection: string; id: string },
  fields: Collection["fields"],
  which: Which | undefined,
) {
  const isVersion = typeof which === "number";
  const { data, error } = useQuery({
    ...versionQuery(entry, isVersion ? which : 0),
    enabled: isVersion,
  });
  return {
    said: data && isVersion ? { values: flatten(fields, data), titles: data.titles } : undefined,
    error: isVersion ? error : null,
  };
}

interface ComparisonProps extends Omit<Parameters<typeof Differences>[0], "before"> {
  before: Values;
  /** Says that there is nothing to see. */
  same: string;
}

function Comparison({ before, same, ...props }: ComparisonProps) {
  const { fields, now } = props;
  // What only one of them has is a difference too.
  const all = { ...Object.fromEntries(Object.keys(now).map((key) => [key, null])), ...before };
  return (
    <div className="ui-panel">
      {changedKeys(fields, all, now).length ? (
        <div className="-my-4 [&>ul]:border-y-0">
          <Differences {...props} before={all} />
        </div>
      ) : (
        <p>{same}</p>
      )}
    </div>
  );
}

/** On a phone the list gives way to what somebody opened, so the focus goes there with them. */
function useFocusWhenHidden(chosen: Which | undefined) {
  const heading = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const last = useRef(chosen);
  useEffect(() => {
    if (last.current === chosen) return;
    const before = last.current;
    last.current = chosen;
    const { activeElement } = document;
    const isSeen = activeElement !== document.body && activeElement?.checkVisibility();
    if (isSeen) return;
    if (chosen !== undefined) heading.current?.focus();
    else if (before !== undefined)
      list.current?.querySelector<HTMLElement>("a[aria-current]")?.focus();
  }, [chosen]);
  return { heading, list };
}
