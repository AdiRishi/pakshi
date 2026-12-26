import { isSameEverywhere } from "@repo/definition";
import { StaffRefusal } from "@repo/staff-client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Actions } from "../actions/panel.tsx";
import { Button } from "../components/button.tsx";
import { LeaveGuard } from "../components/leave-guard.tsx";
import { Alert, Loading, LoadFailed, Notice } from "../components/states.tsx";
import { usePreviewRoom } from "../components/use-width.ts";
import { useExplain } from "../errors.ts";
import { nameOf, useDescribe } from "../fields/describe.ts";
import { byPath, EditingProvider, problemsOf, type Editing } from "../fields/editing.ts";
import type { Values } from "../fields/values.ts";
import { formatMoment } from "../format/dates.ts";
import { Page } from "../layout/page.tsx";
import { datesIn } from "../records/repeat.ts";
import { Clashes } from "../saving/clashes.tsx";
import { isSame } from "../saving/merge.ts";
import { NotFound } from "../shell/not-found.tsx";
import {
  useSiteLanguageName,
  useClock,
  useCollection,
  useSite,
  type Collection,
} from "../shell/site.ts";
import { Addresses } from "./addresses.tsx";
import { entryQuery } from "./data.ts";
import { keyFor, partsOf, seoKey, shared, type Opened, type Seo } from "./draft.ts";
import { EntryFields, valuesIn } from "./entry-fields.tsx";
import { EntryHeader } from "./entry-header.tsx";
import { Languages } from "./languages.tsx";
import { standingOf } from "./online.ts";
import { PageBeside } from "./page-beside.tsx";
import { Sharing } from "./sharing.tsx";
import { useDraft } from "./use-draft.ts";
import { stepError, useSteps, type Step } from "./use-publish.ts";

interface EntryPageProps {
  collection: string;
  id: string;
  /** Nobody has saved it yet, as far as the address knows. */
  isNew: boolean;
}

/** One entry at a time. Without the key, the text of one could be saved into the next. */
export const EntryPage = (props: EntryPageProps) => (
  <OpenEntry key={`${props.collection} ${props.id}`} {...props} />
);

function OpenEntry({ collection: name, id, isNew }: EntryPageProps) {
  const collection = useCollection(name);
  const query = useQuery({ ...entryQuery(name, id), enabled: collection !== undefined });
  const isMissing = query.error instanceof StaffRefusal && query.error.code === "not_found";
  // The page stays the same when a new entry is saved for the first time.
  const [isEmpty, setIsEmpty] = useState(false);
  if (isNew && isMissing && !isEmpty) setIsEmpty(true);
  if (!collection || (collection.made !== "content" && collection.made !== "single"))
    return <NotFound />;
  if (query.data || isEmpty)
    return <Entry collection={collection} id={id} opened={query.data} isNew={isNew} />;
  if (isMissing && !isNew) return <NotFound />;
  return (
    <Page title={collection.label} width="text">
      {query.error && !isMissing ? (
        <LoadFailed error={query.error} retry={() => query.refetch()} />
      ) : (
        <Loading rows={6} />
      )}
    </Page>
  );
}

interface EntryProps {
  collection: Collection;
  id: string;
  opened: Opened | undefined;
  isNew: boolean;
}

const noSeo: Seo = { title: null, description: null, image: null };
const besideKey = "pakshi.studio.page-beside";

function Entry({ collection, id, opened, isNew }: EntryProps) {
  const { t } = useTranslation();
  const { languages } = useSite();
  const clock = useClock();
  const client = useQueryClient();
  const explain = useExplain();
  const describe = useDescribe();
  const languageName = useSiteLanguageName();
  const { name, fields, path, label, made } = collection;
  const entry = { collection: name, id };
  const form = useRef<HTMLDivElement>(null);
  const [language, setLanguage] = useState<string>(languages[0]);
  const [compared, setCompared] = useState<string>();
  const [tries, setTries] = useState(0);
  /** What it said when somebody last tried to publish it. */
  const [tried, setTried] = useState<Values>({});
  const [prefersBeside, setPrefersBeside] = useState(
    () => localStorage.getItem(besideKey) !== "no",
  );
  const isBeside = usePreviewRoom() && prefersBeside && path !== null;
  const setBeside = (next: boolean) => {
    localStorage.setItem(besideKey, next ? "yes" : "no");
    setPrefersBeside(next);
  };

  const editing = useDraft({ collection, id, opened, isNew });
  const { draft, saved, edits, state, error, clash } = editing;
  const steps = useSteps(draft, entry);
  const refused = stepError(steps.error);
  const now = { ...saved, ...edits };
  const problems = problemsOf(refused, ({ field, language: where }) => {
    const key = keyFor(fields, field, where ?? languages[0]);
    return isSame(now[key], tried[key]);
  });
  const standing = (one: string) =>
    standingOf(one, state, (language) =>
      Object.entries(edits).some(
        ([key, value]) => partsOf(key).language === language && !isSame(value, saved[key]),
      ),
    );

  /** Otherwise only the texts for search engines differ, and they have the question beside them. */
  const asksLanguage = languages.length > 1 && !isSameEverywhere(collection);
  const choice = { value: language, standingOf: standing, problems, onChange: setLanguage };

  const values = valuesIn(fields, now, language);
  const titles = opened?.titles ?? [];
  const { title: named } = collection;
  const ownTitle =
    named !== null && fields[named] && describe(fields[named], values[named], titles);
  const title =
    made === "single"
      ? label
      : ownTitle || (state ? t("common.untitled") : t("content.newIn", { label }));
  const place: Editing = {
    collection: name,
    area: "content",
    language,
    titles,
    problems: byPath(problems.filter((one) => (one.language ?? language) === language)),
    tries,
    readOnly: false,
  };

  function start(step: Step, onDone?: () => void) {
    setTried(now);
    steps.mutate(step, {
      onSuccess: () => onDone?.(),
      onError: (problem) => {
        onDone?.();
        if (problem instanceof StaffRefusal) {
          // Show the language that isn't finished, if it is another one.
          const missing = problem.problems.flatMap((one) => one.language ?? []);
          if (missing[0] && !missing.includes(language)) setLanguage(missing[0]);
        }
        setTries((count) => count + 1);
      },
    });
  }
  useEffect(() => {
    if (tries) focusFirst(form.current);
  }, [tries]);

  return (
    <div className={clsx(isBeside && "grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)]")}>
      <title>{title}</title>
      <div className="@container min-w-0 [--bar-height:calc(var(--frame-top)+4rem)] lg:[--bar-height:4.25rem]">
        <EntryHeader
          collection={collection}
          entry={entry}
          title={title}
          language={language}
          standingOf={standing}
          editing={editing}
          steps={steps}
          onStep={start}
          canRepeat={
            made === "content" && collection.can.create && datesIn(fields, values).length > 0
          }
          isBeside={isBeside}
          onBeside={() => setBeside(true)}
        />
        <div ref={form} className="max-w-[52rem] px-5 pt-6 pb-20 sm:px-8 lg:px-12 lg:pt-8">
          <h1 className="mb-6 text-2xl wrap-anywhere lg:text-3xl">{title}</h1>
          <div className="mb-6 grid gap-3 empty:hidden">
            {state?.problem && (
              <Notice tone="attention">
                {t("content.wasStopped")} {state.problem}
              </Notice>
            )}
            {state?.scheduled && (
              <Notice
                action={
                  collection.can.publish && (
                    <Button
                      pending={steps.isPending && steps.variables.kind === "unschedule"}
                      onClick={() => start({ kind: "unschedule" })}
                    >
                      {t("content.dontPublish")}
                    </Button>
                  )
                }
              >
                {t("content.goesOnline", {
                  when: formatMoment(state.scheduled.at, clock),
                  count: asksLanguage ? languages.length : 1,
                  languages: state.scheduled.languages.map(languageName).join(", "),
                })}
              </Notice>
            )}
            {error && (
              <Alert>
                <p>{t("saving.failed")}</p>
                <p>{explain(error)}</p>
                <button
                  type="button"
                  className="mt-1 font-medium underline underline-offset-4"
                  onClick={() => {
                    draft.save().catch(reportError);
                  }}
                >
                  {t("common.retry")}
                </button>
              </Alert>
            )}
            {refused &&
              (problemsOf(refused).length > 0 ? (
                problems.length > 0 && (
                  <Alert>{t("content.unfinished", { count: problems.length })}</Alert>
                )
              ) : (
                <Alert>{explain(refused)}</Alert>
              ))}
          </div>
          {clash && (
            <Clashes
              by={clash.by}
              clashes={clash.keys.flatMap((key) => {
                const one = partsOf(key);
                const field = one.name ? fields[one.name] : ({ kind: "text" } as const);
                if (!field) return [];
                const what = one.name ? nameOf(one.name, field) : t("sharing.title");
                const inLanguage =
                  one.language === shared || languages.length === 1
                    ? ""
                    : ` (${languageName(one.language)})`;
                return [{ key, field, label: what + inLanguage }];
              })}
              mine={edits}
              theirs={saved}
              titles={titles}
              onChoose={draft.choose}
            />
          )}
          {opened && opened.actions.length > 0 && (
            <div className="mb-8">
              <Actions
                collection={collection}
                area="content"
                id={id}
                language={language}
                values={values}
                available={opened.actions}
                titles={titles}
                onDone={() => client.invalidateQueries({ queryKey: entryQuery(name, id).queryKey })}
              />
            </div>
          )}
          {asksLanguage && (
            <Languages {...choice} compare={{ language: compared, onChange: setCompared }} />
          )}
          <EditingProvider value={place}>
            <EntryFields
              collection={collection}
              id={id}
              draft={draft}
              all={now}
              language={language}
              compared={compared}
              addresses={opened?.addresses ?? []}
              titles={titles}
            />
          </EditingProvider>
          {path !== null && (
            <>
              <Sharing
                language={language}
                languages={!asksLanguage && languages.length > 1 && <Languages {...choice} />}
                seo={seoOf(now[seoKey(language)])}
                fallback={
                  opened?.languages.find((one) => one.language === language)?.seoFromEntry ?? noSeo
                }
                readOnly={!collection.can.change}
                onChange={(change) => draft.change(seoKey(language), (one) => change(seoOf(one)))}
              />
              <Addresses entry={entry} addresses={opened?.addresses ?? []} />
            </>
          )}
        </div>
      </div>
      {isBeside && (
        <PageBeside
          entry={entry}
          language={language}
          state={state}
          path={path}
          onClose={() => setBeside(false)}
        />
      )}
      <LeaveGuard isUnsaved={async () => !(await draft.save())} warns={draft.isUnsaved} />
    </div>
  );
}

// SAFETY: `flatten` and `Sharing` are the only ones to write this key.
const seoOf = (value: Values[string] | undefined) => (value as Seo | undefined) ?? noSeo;

const focusFirst = (within: HTMLElement | null) => {
  const first = within?.querySelector<HTMLElement>("[aria-invalid='true'], [data-invalid]");
  first?.focus({ preventScroll: true });
  first?.scrollIntoView({ block: "center" });
};
