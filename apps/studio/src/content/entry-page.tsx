import { isSameEverywhere } from "@repo/definition";
import { StaffRefusal } from "@repo/staff-client";
import {
  Button,
  Failed,
  Form,
  Loading,
  Notice,
  Page,
  SidePanel,
  toast,
  useFormat,
  type SavingOptions,
} from "@repo/ui";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ExternalLink, Eye } from "lucide-react";
import { useEffect, useId, useState } from "react";

import { Actions } from "../actions/panel.tsx";
import { api } from "../api.ts";
import { Anchor } from "../components/anchor.tsx";
import { LeaveGuard } from "../components/leave-guard.tsx";
import { usePreviewRoom } from "../components/use-width.ts";
import { useDescribe } from "../fields/describe.ts";
import { byPath, EditingProvider, problemsOf, type Editing } from "../fields/editing.ts";
import type { Values } from "../fields/values.ts";
import { useWords } from "../i18n/words.ts";
import { wayOf } from "../lists/way.ts";
import { Related } from "../records/related.tsx";
import { datesIn } from "../records/repeat.ts";
import { Clashes } from "../saving/clashes.tsx";
import { isSame } from "../saving/merge.ts";
import { NotFound } from "../shell/not-found.tsx";
import { useCollection, useSite, useSiteLanguageName, type Collection } from "../shell/site.ts";
import { Addresses } from "./addresses.tsx";
import { entryQuery } from "./data.ts";
import { changedKeys, Differences, useKeyName, useSharingFields } from "./differences.tsx";
import { keyFor, partsOf, seoKey, shared, type Opened, type Seo } from "./draft.ts";
import { words } from "./editor-words.ts";
import { EntryFields, valuesIn } from "./entry-fields.tsx";
import { Languages } from "./languages.tsx";
import { languagesToOffer, standingOf } from "./online.ts";
import { OtherLanguage } from "./other-language.tsx";
import { PagePreview } from "./page-preview.tsx";
import { placeOf } from "./pressed.ts";
import { PublishDialog } from "./publish-dialog.tsx";
import { RepeatEntry } from "./repeat-entry.tsx";
import { SendBackDialog } from "./send-back.tsx";
import { Sharing } from "./sharing.tsx";
import { EntryMark } from "./state.tsx";
import { useDraft } from "./use-draft.ts";
import { useEntryMenu } from "./use-entry-menu.tsx";
import { useOnline, versionsQuery } from "./use-online.ts";
import { NotSaved, useSteps, type Step } from "./use-publish.ts";
import { Versions } from "./versions.tsx";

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
  // A colleague can have changed it since somebody last had it open.
  const query = useQuery({
    ...entryQuery(name, id),
    staleTime: 0,
    enabled: collection !== undefined,
  });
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
    <Page title={collection.label}>
      {query.error && !isMissing ? (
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

interface EntryProps {
  collection: Collection;
  id: string;
  opened: Opened | undefined;
  isNew: boolean;
}

type Asked =
  | "publish"
  | "schedule"
  | "ask_review"
  | "send_back"
  | "versions"
  | "repeat"
  | "changes";

const noSeo: Seo = { title: null, description: null, image: null };

function Entry({ collection, id, opened, isNew }: EntryProps) {
  const text = useWords(words);
  const { momentInside } = useFormat();
  const { languages } = useSite();
  const client = useQueryClient();
  const describe = useDescribe();
  const languageName = useSiteLanguageName();
  const hasPreviewRoom = usePreviewRoom();
  const formId = useId();
  const { name, fields, path, label, made, can } = collection;
  const entry = { collection: name, id };
  const [language, setLanguage] = useState<string>(languages[0]);
  const [otherLanguage, setOtherLanguage] = useState<string>();
  const [asked, setAsked] = useState<Asked>();
  /** Hears whether it went online, once somebody has answered the question of the button. */
  const [answer, setAnswer] = useState<{ readonly give: (isDone: boolean) => void }>();
  const [reached, setReached] = useState<Editing["reached"]>();
  const [tries, setTries] = useState(0);
  /** Why it couldn't go online, and what it said then. */
  const [refused, setRefused] = useState<{ readonly why: StaffRefusal; readonly values: Values }>();
  const [isSending, setIsSending] = useState(false);

  const editing = useDraft({ collection, id, opened, isNew });
  const { draft, saved, edits, state, error, clash, isSaving } = editing;
  const runStep = useSteps(draft, entry);
  const now = { ...saved, ...edits };
  const problems = problemsOf(refused?.why, ({ field, language: where }) => {
    const key = keyFor(fields, field, where ?? languages[0]);
    return isSame(now[key], refused?.values[key]);
  });
  const standing = (one: string) =>
    standingOf(one, state, (language) =>
      Object.entries(edits).some(
        ([key, value]) => partsOf(key).language === language && !isSame(value, saved[key]),
      ),
    );
  /** Otherwise only the texts for search engines differ. */
  const asksLanguage = languages.length > 1 && !isSameEverywhere(collection);

  const values = valuesIn(fields, now, language);
  const titles = opened?.titles ?? [];
  const { title: named } = collection;
  const ownTitle =
    named !== null && fields[named] && describe(fields[named], values[named], titles);
  const title = made === "single" ? label : ownTitle || (state ? text.untitled : text.newIn(label));

  const online = useOnline(entry, fields, state);
  const changed = online ? changedKeys(online.values, now) : [];
  const nameOfKey = useKeyName(fields);
  const sharing = useSharingFields();
  const isOnline = Boolean(state?.published.length);
  const isEdited = draft.isUnsaved || !isOnline || Boolean(state?.changed.length);

  const { data: unfinished } = useQuery({
    queryFn: () => api.call("content.unfinished", { ...entry, language }),
    queryKey: ["content.unfinished", entry, language, state?.revision],
    enabled: state !== null,
    staleTime: Infinity,
    placeholderData: keepPreviousData,
  });

  function reach(place: string | undefined) {
    if (place !== undefined) setReached({ path: place });
  }
  useEffect(() => {
    if (!reached) return;
    const field = document.querySelector(`[data-field="${CSS.escape(reached.path)}"]`);
    field?.scrollIntoView({ block: "center" });
    // The tools above a text come before it, and are only the second choice.
    const written = field?.querySelector<HTMLElement>("input, textarea, [contenteditable=true]");
    (written ?? field?.querySelector("button"))?.focus({ preventScroll: true });
  }, [reached]);

  /** Runs a step, and shows on the page what is in its way. Anything else is for whoever asked. */
  async function run(step: Step) {
    setIsSending(true);
    try {
      await runStep(step);
      setRefused(undefined);
      return true;
    } catch (problem) {
      if (problem instanceof NotSaved) return false;
      if (!(problem instanceof StaffRefusal) || !problem.problems.length) throw problem;
      setRefused({ why: problem, values: now });
      setTries((count) => count + 1);
      // Show the language that isn't finished, if it is another one.
      const missing = problem.problems.flatMap((one) => one.language ?? []);
      if (missing[0] && !missing.includes(language)) setLanguage(missing[0]);
      return false;
    } finally {
      setIsSending(false);
    }
  }

  function putBack(old: Values) {
    for (const [key, value] of Object.entries(old)) draft.change(key, value);
  }
  async function restore(number: number) {
    await runStep({ kind: "restore", number });
    toast.success(text.isBack);
    setAsked(undefined);
  }
  async function discard() {
    if (!online) return;
    await runStep({ kind: "restore", number: online.number });
    const [kept] = await client.query({ ...versionsQuery(entry), staleTime: 0 });
    toast.success(text.isDiscarded, {
      ...(kept &&
        !kept.isPublished && {
          action: { label: text.undo, onAction: () => restore(kept.number) },
        }),
    });
  }

  const saving: SavingOptions = {
    ...(can.publish
      ? {
          submit: text.publish,
          done: text.isOnline,
          needsPerson: { kind: "publish", consequence: text.keptWhy },
        }
      : { submit: text.askReview, done: text.isAsked, note: text.askReviewWhy }),
    kept: {
      discard:
        online && changed.length
          ? {
              label: text.discard,
              onAction: discard,
              asks: {
                kind: "delete",
                question: text.discardTitle,
                consequence: text.discardWhy,
                confirm: text.discardConfirm,
              },
            }
          : undefined,
    },
  };
  const more = useEntryMenu({
    collection,
    id,
    title,
    draft,
    state,
    canRepeat: made === "content" && can.create && datesIn(fields, values).length > 0,
    runStep,
    onOpen: setAsked,
  });
  const review = state?.review;
  const usual = asksLanguage ? languagesToOffer(collection, languages, language) : languages;
  const offered = review?.kind === "asked" ? review.languages : usual;
  const pageOnline = state?.published.find((one) => one.language === language)?.page;
  const isWritten = made === "single" || state !== null || draft.isUnsaved;

  const place: Editing = {
    collection: name,
    area: "content",
    language,
    titles,
    problems: byPath(problems.filter((one) => (one.language ?? language) === language)),
    tries,
    readOnly: false,
    reached,
    below: ({ field, path: at, onChange }) => {
      const isShared = keyFor(fields, at, language).startsWith(`${shared}/`);
      if (otherLanguage === undefined || otherLanguage === language || isShared) return null;
      return (
        <OtherLanguage
          language={otherLanguage}
          name={at}
          field={field}
          value={valuesIn(fields, now, otherLanguage)[at]}
          titles={titles}
          onCopy={onChange}
        />
      );
    },
  };

  return (
    <Page
      title={title}
      {...(made === "content" && {
        back: {
          label,
          link: (
            <Link
              to="/content/$collection"
              params={{ collection: name }}
              search={wayOf(name)?.address ?? {}}
            />
          ),
        },
      })}
      state={<EntryMark state={state} />}
      facts={
        <output>
          {isSaving
            ? text.saving
            : error || !isWritten
              ? null
              : draft.isUnsaved
                ? text.notSaved
                : state && text.saved}
        </output>
      }
      actions={[
        ...(path !== null && !hasPreviewRoom && state
          ? [
              {
                label: text.seeDraft,
                icon: <Eye aria-hidden />,
                onAction: () => openDraft(draft, { ...entry, language }),
              },
            ]
          : []),
        ...(pageOnline
          ? [
              {
                label: text.openPage,
                icon: <ExternalLink aria-hidden />,
                link: <Anchor href={pageOnline} target="_blank" />,
              },
            ]
          : []),
      ]}
      more={more}
      saving={saving}
      {...(path !== null && {
        preview: hasPreviewRoom ? (
          <PagePreview
            entry={entry}
            language={language}
            state={state}
            path={path}
            isShown={unfinished?.isShown ?? true}
            isUnfinished={Boolean(unfinished?.missing.length)}
            onPress={(pressed) => reach(placeOf(pressed, fields, values))}
          />
        ) : null,
      })}
    >
      <div className="grid max-w-3xl grid-cols-[minmax(0,1fr)] gap-6">
        <div className="grid gap-3 empty:hidden">
          {state?.problem && (
            <Notice tone="bad" title={text.wasStopped}>
              {state.problem}
            </Notice>
          )}
          {state?.scheduled && (
            <Notice
              actions={
                can.publish
                  ? [
                      {
                        label: text.dontPublish,
                        onAction: async () => {
                          await runStep({ kind: "unschedule" });
                          toast.success(text.staysDraft);
                        },
                      },
                    ]
                  : []
              }
            >
              {text.goesOnline(
                momentInside(state.scheduled.at),
                asksLanguage ? state.scheduled.languages.map(languageName) : [],
              )}
            </Notice>
          )}
          {review?.kind === "asked" && can.publish && (
            <Notice
              tone="waiting"
              title={text.asks(review.by)}
              actions={[{ label: text.sendBack, onAction: () => setAsked("send_back") }]}
            >
              {asksLanguage ? text.asksIn(review.languages.map(languageName)) : text.asksToPublish}
            </Notice>
          )}
          {review?.kind === "asked" && !can.publish && (
            <Notice
              title={text.waits}
              actions={
                can.change
                  ? [
                      {
                        label: text.withdraw,
                        onAction: async () => {
                          await runStep({ kind: "withdraw_review" });
                          toast.success(text.isWithdrawn);
                        },
                      },
                    ]
                  : []
              }
            >
              {text.waitsWhy}
            </Notice>
          )}
          {review?.kind === "sent_back" && (
            <Notice tone="waiting" title={text.cameBack(review.by)}>
              <span className="whitespace-pre-line">{review.note}</span>
            </Notice>
          )}
          {error && (
            <Notice
              tone="bad"
              title={text.failed}
              actions={[
                {
                  label: text.retry,
                  onAction: async () => {
                    await draft.save();
                  },
                },
              ]}
            >
              {text.failedWhy}
            </Notice>
          )}
          {problems.length > 0 && <Notice tone="bad">{text.unfinished(problems.length)}</Notice>}
          {changed.length > 0 && (
            <div>
              <Button label={text.changed(changed.length)} onAction={() => setAsked("changes")} />
            </div>
          )}
        </div>
        {clash && (
          <Clashes
            by={clash.by}
            clashes={clash.keys.map((key) => ({
              key,
              label: nameOfKey(key),
              field: fields[partsOf(key).name] ?? sharing,
            }))}
            mine={edits}
            theirs={saved}
            titles={titles}
            onChoose={draft.choose}
          />
        )}
        {opened && opened.actions.length > 0 && (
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
        )}
        <Form
          form={{
            id: formId,
            hasChanges:
              isEdited && isWritten && (can.publish || (can.change && review?.kind !== "asked")),
            isSaving: isSending,
            problem: undefined,
            refusals: tries,
            check: () => true,
            send: () =>
              new Promise((resolve) => {
                setAnswer({ give: resolve });
                setAsked(can.publish ? "publish" : "ask_review");
              }),
            discard: () => {},
            reset: () => {},
          }}
        >
          {languages.length > 1 && (
            <Languages
              value={language}
              standingOf={standing}
              problems={problems}
              onChange={setLanguage}
              other={{ language: otherLanguage, onChange: setOtherLanguage }}
            />
          )}
          {unfinished && unfinished.missing.length > 0 && problems.length === 0 && (
            <div className="text-muted-foreground">
              <p>{asksLanguage ? text.missingIn(languageName(language)) : text.missing}</p>
              <ul className="list-disc ps-5">
                {unfinished.missing.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          )}
          <EditingProvider value={place}>
            <EntryFields
              collection={collection}
              id={id}
              draft={draft}
              all={now}
              language={language}
              addresses={opened?.addresses ?? []}
            />
          </EditingProvider>
          {path !== null && (
            <div className="border-border grid gap-1 border-t pt-3">
              {can.change && (
                <Sharing
                  key={language}
                  language={language}
                  seo={seoOf(now[seoKey(language)])}
                  fallback={
                    opened?.languages.find((one) => one.language === language)?.seoFromEntry ??
                    noSeo
                  }
                  onChange={(change) => draft.change(seoKey(language), (one) => change(seoOf(one)))}
                />
              )}
              <Addresses
                entry={entry}
                addresses={opened?.addresses ?? []}
                canFree={can.change && (can.publish || !isOnline)}
              />
            </div>
          )}
        </Form>
        {state && <Related collection={name} id={id} title={title} />}
      </div>

      {asked === "send_back" && review?.kind === "asked" && (
        <SendBackDialog
          name={review.by}
          onSend={async (note) => {
            await runStep({ kind: "send_back", note });
            toast.success(text.isSentBack(review.by));
          }}
          onClose={() => setAsked(undefined)}
        />
      )}
      {(asked === "publish" || asked === "schedule" || asked === "ask_review") && (
        <PublishDialog
          kind={asked}
          title={title}
          state={state}
          languages={offered}
          asksLanguages={asksLanguage}
          standingOf={standing}
          changed={changed.map(nameOfKey)}
          onStep={async (step) => {
            const isDone = await run(step);
            if (isDone && step.kind === "schedule")
              toast.success(text.isPlanned(momentInside(step.at)));
            return isDone;
          }}
          onClose={(isDone) => {
            setAsked(undefined);
            answer?.give(isDone);
            setAnswer(undefined);
          }}
        />
      )}
      {asked === "repeat" && (
        <RepeatEntry
          entry={entry}
          collection={collection}
          title={title}
          onClose={() => setAsked(undefined)}
        />
      )}
      {asked === "versions" && (
        <Versions
          entry={entry}
          fields={fields}
          now={now}
          canChange={can.change}
          onPutBack={putBack}
          onRestore={restore}
          onClose={() => setAsked(undefined)}
        />
      )}
      {asked === "changes" && online && (
        <SidePanel
          isOpen
          isWide
          onOpenChange={() => setAsked(undefined)}
          title={text.changedTitle}
          description={text.changedWhy}
        >
          <Differences
            fields={fields}
            before={online.values}
            now={now}
            titles={[...online.titles, ...titles]}
            beforeName={text.online}
            canPutBack={can.change}
            onPutBack={(key) => putBack({ [key]: online.values[key] ?? null })}
          />
        </SidePanel>
      )}
      <LeaveGuard isUnsaved={async () => !(await draft.save())} warns={draft.isUnsaved} />
    </Page>
  );
}

/** Shows the draft in a tab of its own, for a window without room beside the fields. */
async function openDraft(
  draft: ReturnType<typeof useDraft>["draft"],
  entry: { collection: string; id: string; language: string },
) {
  // It has to open while the person's press still counts, and gets its address later.
  const tab = window.open("", "_blank");
  if (tab) tab.opener = null;
  try {
    // The page itself says why it couldn't be saved.
    if (await draft.save({ isForced: true })) {
      const { url } = await api.call("content.preview", entry);
      if (tab) tab.location.href = url;
    } else tab?.close();
  } catch (problem) {
    tab?.close();
    throw problem;
  }
}

// SAFETY: `flatten` and `Sharing` are the only ones to write this key.
const seoOf = (value: Values[string] | undefined) => (value as Seo | undefined) ?? noSeo;
