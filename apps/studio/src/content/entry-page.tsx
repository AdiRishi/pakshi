import { differsByLanguage, isSameEverywhere } from "@repo/definition";
import { StaffRefusal } from "@repo/staff-client";
import {
  Button,
  EditorPage,
  Failed,
  Form,
  Loading,
  Notice,
  Page,
  SidePanel,
  toast,
  useEditorView,
  useFormat,
  type SavingOptions,
} from "@repo/ui";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import clsx from "clsx";
import { ExternalLink } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { Actions } from "../actions/panel.tsx";
import { api } from "../api.ts";
import { Anchor } from "../components/anchor.tsx";
import { LeaveGuard } from "../components/leave-guard.tsx";
import { useExplain } from "../errors.ts";
import { useDescribe } from "../fields/describe.ts";
import { byPath, EditingProvider, problemsOf, type Editing } from "../fields/editing.ts";
import { Described } from "../fields/files.tsx";
import { isBlank, type Values } from "../fields/values.ts";
import { backToList } from "../lists/way.ts";
import { Related } from "../records/related.tsx";
import { datesIn } from "../records/repeat.ts";
import { isSame } from "../saving/merge.ts";
import { usePageNames } from "../shell/menu.tsx";
import { NotFound } from "../shell/not-found.tsx";
import { useCollection, useSite, useSiteLanguageName, type Collection } from "../shell/site.ts";
import { additionsTo } from "../shop/products/additions.tsx";
import { Addresses } from "./addresses.tsx";
import { entryQuery, openEntryQuery } from "./data.ts";
import { Differences } from "./differences.tsx";
import { DraftClashes, DraftNotices, News } from "./draft-notices.tsx";
import { isGone, partsOf, seoKey, shared, type Opened, type Seo } from "./draft.ts";
import { EntryFields, isArticle, valuesIn } from "./entry-fields.tsx";
import { FieldPicker } from "./field-picker.tsx";
import { Languages } from "./languages.tsx";
import { OtherLanguage } from "./other-language.tsx";
import { PagePreview } from "./page-preview.tsx";
import { namesIn } from "./parted.ts";
import { fieldPathForClick } from "./preview-target.ts";
import { PublicationNotices } from "./publication-notices.tsx";
import { RepeatEntry } from "./repeat-entry.tsx";
import { SendBackDialog } from "./send-back.tsx";
import { Sharing } from "./sharing.tsx";
import { EntryMark } from "./state.tsx";
import { useTree } from "./tree.tsx";
import { useDecision } from "./use-decision.tsx";
import { useDuplicate } from "./use-duplicate.tsx";
import { useEntryMenu } from "./use-entry-menu.tsx";
import { useEntry } from "./use-entry.ts";
import { useEditorWords } from "./use-list-words.ts";
import { NotSaved, type Step } from "./use-publish.ts";
import { WhenDialog } from "./when-dialog.tsx";
import { WhereItStands } from "./where-it-stands.tsx";

interface EntryPageProps {
  collection: string;
  id: string;
  /** Nobody has saved it yet, as far as the address knows. */
  isNew: boolean;
  /** What the address asks for: the language to write in, and one to have in view. */
  language?: string | undefined;
  beside?: string | undefined;
}

/** One entry at a time. Without the key, the text of one could be saved into the next. */
export const EntryPage = (props: EntryPageProps) => (
  <OpenEntry key={`${props.collection} ${props.id}`} {...props} />
);

function OpenEntry({ collection: name, id, isNew, language, beside }: EntryPageProps) {
  const collection = useCollection(name);
  const query = useQuery({ ...openEntryQuery(name, id), enabled: collection !== undefined });
  const isMissing = query.error instanceof StaffRefusal && query.error.code === "not_found";
  // The page stays the same when a new entry is saved for the first time.
  const [isEmpty, setIsEmpty] = useState(false);
  if (isNew && isMissing && !isEmpty) setIsEmpty(true);
  if (!collection || (collection.made !== "content" && collection.made !== "single"))
    return <NotFound />;
  if (query.data || isEmpty)
    return (
      <Described value={query.data?.described ?? {}}>
        <Entry
          collection={collection}
          id={id}
          opened={query.data}
          isNew={isNew}
          isDeleted={isMissing}
          language={language}
          beside={beside}
        />
      </Described>
    );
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

interface EntryProps extends Pick<EntryPageProps, "language" | "beside"> {
  collection: Collection;
  id: string;
  opened: Opened | undefined;
  isNew: boolean;
  /** The server doesn't have it any more. */
  isDeleted: boolean;
}

type Asked = "send_back" | "repeat" | "offline" | "date" | "news" | "changes";

const noSeo: Seo = { title: null, description: null, image: null };

function Entry({ collection, id, opened, isNew, isDeleted, language: wanted, beside }: EntryProps) {
  const text = useEditorWords(collection.name);
  const { momentInside } = useFormat();
  const { languages } = useSite();
  const client = useQueryClient();
  const describe = useDescribe();
  const explain = useExplain();
  const languageName = useSiteLanguageName();
  const names = usePageNames();
  const formId = useId();
  /** Why it isn't saved, or can't go online yet. */
  const notices = useRef<HTMLDivElement>(null);
  const { name, fields, path, label, made, can } = collection;
  const language = languages.find((one) => one === wanted) ?? languages[0];
  const navigate = useNavigate();
  /** Back leads to the same language, and not through each one that somebody looked at. */
  const setLanguage = (next: string) => {
    navigate({
      to: ".",
      search: (now) => ({ ...now, language: next }),
      replace: true,
      resetScroll: false,
      ignoreBlocker: true,
    }).catch(reportError);
  };
  const [otherLanguage, setOtherLanguage] = useState(languages.find((one) => one === beside));
  const [asked, setAsked] = useState<Asked>();
  const [reached, setReached] = useState<Editing["reached"]>();
  const view = useEditorView({ startsBeside: !isArticle(collection) });
  const [tries, setTries] = useState(0);
  /** Why it couldn't go online, and what it said then. */
  const [refused, setRefused] = useState<{ readonly why: StaffRefusal; readonly values: Values }>();
  const [isSending, setIsSending] = useState(false);

  const open = useEntry({ collection, id, opened, isNew, language });
  const { entry, draft, state, error, isSaving, runStep } = open;
  const { title, now, values, titles, online, nowSeen, complete, changed, standing } = open;
  const isLost = state !== null && (isDeleted || isGone(error));
  const problems = problemsOf(refused?.why, ({ field, language: where }) => {
    const keys = [`${shared}/${field}`, `${where ?? languages[0]}/${field}`];
    return keys.every((key) => isSame(now[key], refused?.values[key]));
  });
  /** Otherwise only the texts for search engines differ. */
  const asksLanguage = languages.length > 1 && !isSameEverywhere(collection);

  const tree = useTree({ fields, values, opened, language });
  const isOnline = Boolean(state?.published.length);
  const published = state?.published.find((one) => one.language === language);
  const isEdited = draft.isUnsaved || !published || Boolean(state?.changed.length);
  /** What counts as soon as it is saved, such as how many there are of a product. */
  const numbers = additionsTo(name).useNumbers(id, isOnline, values);
  const hasNumbers = numbers.count > 0;

  const { data: unfinished } = useQuery({
    queryFn: () => api.call("content.unfinished", { ...entry, language }),
    queryKey: ["content.unfinished", entry, language, state?.revision],
    enabled: state !== null,
    staleTime: Infinity,
    placeholderData: keepPreviousData,
  });

  const isTranslating = languages.some((one) => one === beside);
  const [translated] = useState(wanted);
  // Whoever comes to translate starts at the first thing that is missing.
  const [isArriving, setIsArriving] = useState(isTranslating);
  if (isArriving && unfinished) {
    setIsArriving(false);
    if (unfinished.paths[0] !== undefined) setReached({ path: unfinished.paths[0] });
  }

  function goToField(fieldPath: string | undefined) {
    if (fieldPath === undefined) return;
    view.showFields();
    setReached({ path: fieldPath });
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
      view.showFields();
      // Show the language that isn't finished, if it is another one.
      const missing = problem.problems.flatMap((one) => one.language ?? []);
      if (missing[0] && !missing.includes(language)) setLanguage(missing[0]);
      return false;
    } finally {
      setIsSending(false);
    }
  }

  const { decide, readDraft, question } = useDecision({
    collection,
    open,
    language,
    also: numbers.beforePublishing,
    onStep: async (step) => {
      // They count at once anyway, and nothing goes online with a number that is refused.
      if (step.kind === "publish" && hasNumbers && !(await numbers.save())) return false;
      return run(step);
    },
    onSeeNews: () => setAsked("news"),
  });

  async function restore(number: number) {
    await runStep({ kind: "restore", number });
    toast.success(text.isBack);
  }
  async function bringBack() {
    await api.call("content.bring_back", entry);
    draft.receive(await api.call("content.open", entry), { isMine: true });
    await draft.save();
    await client.invalidateQueries({ queryKey: entryQuery(name, id).queryKey });
    toast.success(text.isBack);
  }
  async function discard() {
    const { undo } = await runStep({ kind: "discard" });
    toast.success(text.isDiscarded, {
      ...(undo !== undefined && {
        action: { label: text.undo, onAction: () => restore(undo) },
      }),
    });
  }

  const review = state?.review;
  /** Translations that somebody has begun and visitors don't see in any version. */
  const unpublished = languages.filter(
    (one) =>
      !state?.published.some((live) => live.language === one) &&
      Object.entries(now).some(([key, value]) => {
        const { language: where, name: field } = partsOf(key);
        return where === one && field !== "" && !isBlank(value);
      }),
  );
  const isWritten = made === "single" || state !== null || draft.isUnsaved;
  const canSend =
    !isLost && isEdited && isWritten && (can.publish || (can.change && review?.kind !== "asked"));
  const saveNumbers = async () => {
    await numbers.save();
  };
  const saving: SavingOptions = {
    ...(!canSend
      ? {
          submit: numbers.says.save,
          needsPerson: {
            kind: "publish",
            consequence: numbers.says.waiting,
          },
        }
      : can.publish
        ? {
            submit: text.publish,
            needsPerson: {
              kind: "publish",
              consequence: hasNumbers ? `${text.keptWhy} ${numbers.says.waiting}` : text.keptWhy,
            },
          }
        : { submit: text.askReview, note: text.askReviewWhy }),
    kept: {
      discard:
        online && changed.length
          ? {
              label: text.discard,
              onAction: discard,
              asks: {
                kind: "delete",
                question: text.discardTitle,
                consequence: unpublished.length
                  ? `${text.discardWhy} ${text.discardKeeps(unpublished.map(languageName))}`
                  : text.discardWhy,
                confirm: text.discardConfirm,
              },
            }
          : undefined,
      also: canSend && hasNumbers ? { label: numbers.says.save, onAction: saveNumbers } : undefined,
    },
  };
  const { duplicate, recovery } = useDuplicate(collection, id, draft);
  const more = useEntryMenu({
    collection,
    id,
    title,
    draft,
    state,
    canRepeat: made === "content" && can.create && datesIn(fields, values).length > 0,
    runStep,
    onDuplicate: duplicate,
    onSchedule: () => decide("schedule"),
    language,
    onOpen: setAsked,
  });

  const place: Editing = {
    collection: name,
    addressAbove: tree.addressAbove,
    area: "content",
    language,
    titles,
    problems: byPath(problems.filter((one) => (one.language ?? language) === language)),
    tries,
    missing: languages.length > 1 ? (unfinished?.paths ?? []) : [],
    names: namesIn(fields, now, [language, ...languages], describe, titles),
    reached,
    below: ({ field, path: at, onChange }) => {
      const isShared = !fields[at] || !differsByLanguage(fields[at]);
      if (otherLanguage === undefined || otherLanguage === language || isShared)
        return tree.noteAt(at);
      return (
        <>
          {tree.noteAt(at)}
          <OtherLanguage
            language={otherLanguage}
            name={at}
            field={field}
            value={valuesIn(fields, now, otherLanguage)[at]}
            titles={titles}
            onCopy={onChange}
          />
        </>
      );
    },
  };

  return (
    <EditorPage
      view={view}
      title={title}
      {...((made === "content" || isTranslating) && {
        back: isTranslating
          ? {
              label: names.translations,
              link: <Link to="/translations" search={{ language: translated }} />,
            }
          : {
              label,
              link: (
                <Link
                  to="/content/$collection"
                  params={{ collection: name }}
                  {...backToList(name)}
                />
              ),
            },
      })}
      state={<EntryMark state={state} collection={name} />}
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
      actions={
        published?.page
          ? [
              {
                label: text.openPage,
                icon: <ExternalLink aria-hidden />,
                link: <Anchor href={published.page} target="_blank" />,
              },
            ]
          : []
      }
      more={isLost ? [] : more}
      saving={saving}
      {...((languages.length > 1 || path !== null) && {
        tools: (
          <>
            {languages.length > 1 && (
              <Languages
                value={language}
                standingOf={standing}
                problems={problems}
                onChange={setLanguage}
                other={{ language: otherLanguage, onChange: setOtherLanguage }}
              />
            )}
            {path !== null && (
              <FieldPicker
                fields={fields}
                values={values}
                showIf={collection.showIf}
                onChoose={goToField}
              />
            )}
          </>
        ),
      })}
      {...(path !== null && {
        preview: (
          <PagePreview
            fields={fields}
            values={values}
            saved={valuesIn(fields, draft.read().saved, language)}
            entry={entry}
            language={language}
            state={state}
            path={path}
            isShown={unfinished?.isShown ?? true}
            isUnfinished={Boolean(unfinished?.missing.length)}
            onPreviewClick={(click) =>
              goToField(fieldPathForClick(click, fields, values, { id, language }))
            }
          />
        ),
      })}
    >
      <div
        className={clsx(
          "grid grid-cols-[minmax(0,1fr)] gap-6",
          isArticle(collection) ? "max-w-6xl" : "max-w-3xl",
        )}
      >
        <div ref={notices} className="grid gap-3 empty:hidden">
          {state && (
            <PublicationNotices
              collection={collection}
              id={id}
              state={state}
              asksLanguage={asksLanguage}
              runStep={runStep}
              planShares={open.planShares}
              onSendBack={() => setAsked("send_back")}
              onTakeAlong={async ({ at, languages: chosen }) => {
                const current = await readDraft();
                if (!current) return;
                const { draftRevision } = current;
                if (await run({ kind: "schedule", languages: chosen, at, draftRevision }))
                  toast.success(text.isTakenAlong);
              }}
            />
          )}
          {isLost && (
            <Notice
              tone="bad"
              title={text.isDeleted}
              actions={can.delete ? [{ label: text.bringItBack, onAction: bringBack }] : []}
            >
              {can.delete ? text.isDeletedWhy : text.isDeletedCopy}
            </Notice>
          )}
          {!isLost && (
            <DraftNotices collection={collection} open={open} onSeeNews={() => setAsked("news")} />
          )}
          {numbers.error && <Notice tone="bad">{explain(numbers.error)}</Notice>}
          {problems.length > 0 && <Notice tone="bad">{text.unfinished(problems.length)}</Notice>}
          {changed.length > 0 && (
            <div>
              <Button label={text.changed(changed.length)} onAction={() => setAsked("changes")} />
            </div>
          )}
        </div>
        <DraftClashes collection={collection} open={open} />
        {!isLost && collection.actions.length > 0 && (
          <Actions
            key={language}
            collection={collection}
            id={id}
            language={language}
            live={online?.live}
            baseRevision={open.baseRevision}
            isEdited={
              draft.isUnsaved ||
              isSaving ||
              isSending ||
              hasNumbers ||
              Boolean(online?.isRefreshing)
            }
            onDone={() => client.invalidateQueries({ queryKey: entryQuery(name, id).queryKey })}
          />
        )}
        <Form
          form={{
            id: formId,
            hasChanges: canSend || hasNumbers,
            isSaving: isSending,
            isReceiving: false,
            problem: undefined,
            refusals: tries,
            check: () => !numbers.isWrong,
            send: async () => {
              if (!canSend) {
                await numbers.save();
                return false;
              }
              await decide(can.publish ? "publish" : "ask_review");
              if (draft.isUnsaved) {
                flushSync(view.showFields);
                notices.current?.scrollIntoView();
              }
              // The question says how it went.
              return false;
            },
            discard: () => {},
            reset: () => {},
          }}
        >
          {state && <WhereItStands entry={entry} state={state} language={language} />}
          {unfinished && unfinished.missing.length > 0 && problems.length === 0 && (
            <div className="text-muted-foreground">
              <p>{asksLanguage ? text.missingIn(languageName(language)) : text.missing}</p>
              <ul className="list-disc ps-5">
                {unfinished.missing.map((line, index) => (
                  <li key={line}>
                    <button
                      type="button"
                      className="hover:text-ink text-start underline underline-offset-4"
                      onClick={() => goToField(unfinished.paths[index])}
                    >
                      {line}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <EditingProvider value={place}>
            {numbers.wrap(
              <EntryFields
                collection={collection}
                id={id}
                draft={draft}
                all={now}
                language={language}
                addresses={opened?.addresses ?? []}
              >
                {path !== null && (
                  <div className="border-border grid grid-cols-[minmax(0,1fr)] gap-1 border-t pt-3">
                    {can.change && (
                      <Sharing
                        key={language}
                        language={language}
                        seo={seoOf(now[seoKey(language)])}
                        fallback={
                          opened?.languages.find((one) => one.language === language)
                            ?.seoFromEntry ?? noSeo
                        }
                        onChange={(change) =>
                          draft.change(seoKey(language), (one) => change(seoOf(one)))
                        }
                      />
                    )}
                    <Addresses
                      entry={entry}
                      addresses={opened?.addresses ?? []}
                      canFree={can.change && (can.publish || !isOnline)}
                    />
                  </div>
                )}
              </EntryFields>,
            )}
          </EditingProvider>
        </Form>
        {state && <Related collection={name} id={id} title={title} />}
      </div>

      {asked === "send_back" && review?.kind === "asked" && (
        <SendBackDialog
          title={text.sendBackTitle(review.by)}
          consequence={text.sendBackWhy(review.by)}
          onSend={async (note) => {
            await runStep({ kind: "send_back", note });
            toast.success(text.isSentBack(review.by));
          }}
          onClose={() => setAsked(undefined)}
        />
      )}
      {question}
      {recovery}
      {state && (asked === "offline" || asked === "date") && (
        <WhenDialog
          asks={asked}
          title={title}
          state={state}
          onChoose={async (at) => {
            if (asked === "offline") {
              await runStep({ kind: "take_offline_at", at });
              toast.success(text.goesOffline(momentInside(at)));
            } else {
              await runStep({ kind: "set_published_at", at });
              toast.success(text.dateChanged);
            }
          }}
          onClose={() => setAsked(undefined)}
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
      {asked === "news" && (
        <News collection={collection} open={open} onClose={() => setAsked(undefined)} />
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
            before={complete(online.values)}
            now={nowSeen}
            titles={[...online.titles, ...titles]}
            beforeName={text.online}
            onPutBack={can.change ? (key) => draft.putBack(key, online.values) : undefined}
          />
        </SidePanel>
      )}
      <LeaveGuard
        isUnsaved={async () => !(await draft.save()) || hasNumbers}
        warns={draft.isUnsaved || hasNumbers}
      />
    </EditorPage>
  );
}

// SAFETY: `flatten` and `Sharing` are the only ones to write this key.
const seoOf = (value: Values[string] | undefined) => (value as Seo | undefined) ?? noSeo;
