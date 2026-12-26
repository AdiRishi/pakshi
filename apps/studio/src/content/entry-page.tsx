import { differsByLanguage, isSameEverywhere } from "@repo/definition";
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
import { useExplain } from "../errors.ts";
import { useDescribe } from "../fields/describe.ts";
import { byPath, EditingProvider, problemsOf, type Editing } from "../fields/editing.ts";
import { Described } from "../fields/files.tsx";
import type { Values } from "../fields/values.ts";
import { useWords } from "../i18n/words.ts";
import { wayOf } from "../lists/way.ts";
import { Related } from "../records/related.tsx";
import { datesIn } from "../records/repeat.ts";
import { Clashes } from "../saving/clashes.tsx";
import { isSame } from "../saving/merge.ts";
import { useMe } from "../shell/me.ts";
import { NotFound } from "../shell/not-found.tsx";
import { useCollection, useSite, useSiteLanguageName, type Collection } from "../shell/site.ts";
import { additionsTo } from "../shop/products/additions.tsx";
import { Addresses } from "./addresses.tsx";
import { entryQuery } from "./data.ts";
import {
  changedKeys,
  Differences,
  useKeyName,
  useSharingFields,
  withAddresses,
} from "./differences.tsx";
import {
  isGone,
  partsOf,
  seoKey,
  shared,
  type EntryState,
  type Opened,
  type Seo,
} from "./draft.ts";
import { words } from "./editor-words.ts";
import { EntryFields, valuesIn } from "./entry-fields.tsx";
import { Languages } from "./languages.tsx";
import { languagesToOffer, standingOf } from "./online.ts";
import { OtherLanguage } from "./other-language.tsx";
import { PagePreview } from "./page-preview.tsx";
import { fieldAt, namesIn } from "./parted.ts";
import { placeOf } from "./pressed.ts";
import { PublishDialog } from "./publish-dialog.tsx";
import { RepeatEntry } from "./repeat-entry.tsx";
import { SendBackDialog } from "./send-back.tsx";
import { Sharing } from "./sharing.tsx";
import { EntryMark } from "./state.tsx";
import { useTree } from "./tree.tsx";
import { useDraft } from "./use-draft.ts";
import { useEntryMenu } from "./use-entry-menu.tsx";
import { useEditorWords } from "./use-list-words.ts";
import { useOnline, versionsQuery } from "./use-online.ts";
import { NotSaved, useSteps, type Step } from "./use-publish.ts";
import { Versions } from "./versions.tsx";
import { WhenDialog } from "./when-dialog.tsx";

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
  // A colleague can change it, plan it, send it back or delete it while it is open.
  const query = useQuery({
    ...entryQuery(name, id),
    staleTime: 0,
    // It opens as it is now, and not as this person saw it an hour ago.
    gcTime: 0,
    refetchInterval: 20_000,
    enabled: collection !== undefined,
  });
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

interface EntryProps {
  collection: Collection;
  id: string;
  opened: Opened | undefined;
  isNew: boolean;
  /** The server doesn't have it any more. */
  isDeleted: boolean;
}

type Asked =
  | "publish"
  | "schedule"
  | "ask_review"
  | "send_back"
  | "versions"
  | "repeat"
  | "offline"
  | "date"
  | "news"
  | "changes";

const noSeo: Seo = { title: null, description: null, image: null };

function Entry({ collection, id, opened, isNew, isDeleted }: EntryProps) {
  const text = useEditorWords(collection.name);
  const { momentInside } = useFormat();
  const { languages } = useSite();
  const client = useQueryClient();
  const { isLooking } = useMe();
  const describe = useDescribe();
  const explain = useExplain();
  const languageName = useSiteLanguageName();
  const hasPreviewRoom = usePreviewRoom();
  const formId = useId();
  const { name, fields, path, label, made, can } = collection;
  const entry = { collection: name, id };
  const [language, setLanguage] = useState<string>(languages[0]);
  const [otherLanguage, setOtherLanguage] = useState<string>();
  const [asked, setAsked] = useState<Asked>();
  const [reached, setReached] = useState<Editing["reached"]>();
  const [tries, setTries] = useState(0);
  /** Why it couldn't go online, and what it said then. */
  const [refused, setRefused] = useState<{ readonly why: StaffRefusal; readonly values: Values }>();
  const [isSending, setIsSending] = useState(false);

  const editing = useDraft({ collection, id, opened, isNew });
  const { draft, saved, edits, state, error, clash, news, step, isSaving } = editing;
  const isLost = state !== null && (isDeleted || isGone(error));
  const runStep = useSteps(draft, entry);
  const now = { ...saved, ...edits };
  const problems = problemsOf(refused?.why, ({ field, language: where }) => {
    const keys = [`${shared}/${field}`, `${where ?? languages[0]}/${field}`];
    return keys.every((key) => isSame(now[key], refused?.values[key]));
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
  const tree = useTree({ fields, values, opened, language });
  const titles = opened?.titles ?? [];
  const { title: named } = collection;
  const ownTitle =
    named !== null && fields[named] && describe(fields[named], values[named], titles);
  const title = made === "single" ? label : ownTitle || (state ? text.untitled : text.newIn(label));

  const online = useOnline(entry, fields, state);
  const complete = (all: Values) => withAddresses(fields, all, opened?.addresses ?? []);
  const nowSeen = complete(now);
  const changed = online ? changedKeys(fields, complete(online.values), nowSeen) : [];
  const nameOfKey = useKeyName(fields);
  const sharing = useSharingFields();
  const isOnline = Boolean(state?.published.length);
  const isEdited = draft.isUnsaved || !isOnline || Boolean(state?.changed.length);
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

  /** What a colleague changed is looked at first, before it goes online. */
  const askTo = (next: Asked) =>
    setAsked(news && (next === "publish" || next === "schedule") ? "news" : next);

  /** Runs a step, and shows on the page what is in its way. Anything else is for whoever asked. */
  async function run(step: Step) {
    setIsSending(true);
    try {
      await runStep(step);
      setRefused(undefined);
      return true;
    } catch (problem) {
      if (problem instanceof NotSaved) return false;
      if (problem instanceof StaffRefusal && problem.code === "condition") {
        // The page has what a colleague did now, and says what to look at.
        const { news: changes, step: taken } = draft.read();
        if (!changes && !taken) toast.error(explain(problem));
        return false;
      }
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

  function putBack(keys: readonly string[], from: Values) {
    for (const key of keys) draft.putBack(key, from);
  }
  async function restore(number: number) {
    await runStep({ kind: "restore", number });
    toast.success(text.isBack);
    setAsked(undefined);
  }
  async function bringBack() {
    await api.call("content.bring_back", entry);
    draft.receive(await api.call("content.open", entry), { isMine: true });
    await draft.save();
    await client.invalidateQueries({ queryKey: entryQuery(name, id).queryKey });
    toast.success(text.isBack);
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

  const review = state?.review;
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
                consequence: text.discardWhy,
                confirm: text.discardConfirm,
              },
            }
          : undefined,
      also: canSend && hasNumbers ? { label: numbers.says.save, onAction: saveNumbers } : undefined,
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
    onOpen: askTo,
  });
  const usual = asksLanguage ? languagesToOffer(collection, languages, language) : languages;
  const offered = review?.kind === "asked" ? review.languages : usual;
  const pageOnline = state?.published.find((one) => one.language === language)?.page;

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
    readOnly: false,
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
      more={isLost ? [] : more}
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
            <Plan
              plan={state.scheduled}
              asksLanguages={asksLanguage}
              canPublish={can.publish}
              onTakeAlong={async ({ at, languages: chosen }) => {
                if (news) setAsked("news");
                else if (await run({ kind: "schedule", languages: chosen, at }))
                  toast.success(text.isTakenAlong);
              }}
              onDrop={async () => {
                await runStep({ kind: "unschedule" });
                toast.success(text.staysDraft);
              }}
            />
          )}
          {state?.offline && (
            <Notice
              title={text.goesOffline(momentInside(state.offline.at))}
              actions={
                can.publish
                  ? [
                      {
                        label: text.stay,
                        onAction: async () => {
                          await runStep({ kind: "take_offline_at", at: null });
                          toast.success(text.stays);
                        },
                      },
                    ]
                  : []
              }
            >
              {null}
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
                // An owner who looks with another role sees what a colleague with it does.
                review.isYours && !isLooking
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
          {isLost && (
            <Notice
              tone="bad"
              title={text.isDeleted}
              actions={can.delete ? [{ label: text.bringItBack, onAction: bringBack }] : []}
            >
              {can.delete ? text.isDeletedWhy : text.isDeletedCopy}
            </Notice>
          )}
          {step && !isLost && (
            <Notice
              title={
                step.did === "due" || step.did === "over"
                  ? text.byTime[step.did]
                  : text.steps[step.did](step.by ?? text.somebody)
              }
              actions={[{ label: text.gotIt, onAction: draft.dismissStep }]}
            >
              {null}
            </Notice>
          )}
          {news && !isLost && (
            <Notice
              tone="waiting"
              title={text.news(news.by ?? text.byCode)}
              actions={[{ label: text.seeNews, onAction: () => setAsked("news") }]}
            >
              {can.publish ? text.newsWhy : null}
            </Notice>
          )}
          {error && !isLost && (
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
              {explain(error)} {text.failedWhy}
            </Notice>
          )}
          {numbers.error && <Notice tone="bad">{explain(numbers.error)}</Notice>}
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
              field: fieldAt(fields, key) ?? sharing,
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
              askTo(can.publish ? "publish" : "ask_review");
              // The question says how it went.
              return false;
            },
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
                {unfinished.missing.map((line, index) => (
                  <li key={line}>
                    <button
                      type="button"
                      className="hover:text-ink text-start underline underline-offset-4"
                      onClick={() => reach(unfinished.paths[index])}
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
              />,
            )}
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
          title={text.sendBackTitle(review.by)}
          consequence={text.sendBackWhy(review.by)}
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
          entry={entry}
          languages={offered}
          asksLanguages={asksLanguage}
          standingOf={standing}
          changed={changed.map(nameOfKey)}
          also={asked === "publish" && hasNumbers ? numbers.says.savedFirst : undefined}
          onStep={async (step) => {
            // They count at once anyway, and nothing goes online with a number that is refused.
            if (step.kind === "publish" && hasNumbers && !(await numbers.save())) return;
            if (!(await run(step))) return;
            if (step.kind === "schedule") toast.success(text.isPlanned(momentInside(step.at)));
            else toast.success(step.kind === "publish" ? text.isOnline : text.isAsked);
          }}
          onClose={() => setAsked(undefined)}
        />
      )}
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
      {asked === "versions" && (
        <Versions
          entry={entry}
          fields={fields}
          now={nowSeen}
          complete={complete}
          canChange={can.change}
          onPutBack={putBack}
          onRestore={restore}
          onClose={() => setAsked(undefined)}
        />
      )}
      {asked === "news" && news && (
        <SidePanel
          isOpen
          isWide
          onOpenChange={() => {
            draft.look();
            setAsked(undefined);
          }}
          title={text.newsTitle(news.by ?? text.byCode)}
          description={text.newsLook}
        >
          <Differences
            fields={fields}
            before={complete(news.before)}
            now={nowSeen}
            titles={titles}
            beforeName={text.before}
            canPutBack={can.change}
            onPutBack={(key) => putBack([key], news.before)}
          />
        </SidePanel>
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
            canPutBack={can.change}
            onPutBack={(key) => putBack([key], online.values)}
          />
        </SidePanel>
      )}
      <LeaveGuard
        isUnsaved={async () => !(await draft.save()) || hasNumbers}
        warns={draft.isUnsaved || hasNumbers}
      />
    </Page>
  );
}

type Planned = NonNullable<EntryState["scheduled"]>;

interface PlanProps {
  plan: Planned;
  asksLanguages: boolean;
  canPublish: boolean;
  /** Plans the draft of now for the same time. */
  onTakeAlong: (plan: Planned) => Promise<void>;
  onDrop: () => Promise<void>;
}

/** What goes online by itself, and whether the latest changes are in it. */
function Plan({ plan, asksLanguages, canPublish, onTakeAlong, onDrop }: PlanProps) {
  const text = useWords(words);
  const { momentInside } = useFormat();
  const languageName = useSiteLanguageName();
  const languages = asksLanguages ? plan.languages.map(languageName) : [];
  const moment = momentInside(plan.at);
  return (
    <Notice
      {...(plan.isOld && { tone: "waiting" })}
      title={(plan.isOld ? text.goesOnlineOld : text.goesOnline)(moment, languages)}
      actions={
        canPublish
          ? [
              ...(plan.isOld ? [{ label: text.takeAlong, onAction: () => onTakeAlong(plan) }] : []),
              { label: text.dontPublish, onAction: onDrop },
            ]
          : []
      }
    >
      {plan.isOld && text.oldPlanWhy}
    </Notice>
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
