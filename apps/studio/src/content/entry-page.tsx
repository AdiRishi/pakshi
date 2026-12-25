import type { Fields, Json } from "@repo/definition";
import { StaffRefusal } from "@repo/staff-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import clsx from "clsx";
import {
  CalendarClock,
  Ellipsis,
  ExternalLink,
  EyeOff,
  History,
  PanelRight,
  Trash2,
} from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";

import { Actions } from "../actions/panel.tsx";
import { api } from "../api.ts";
import { Button, IconButton } from "../components/button.tsx";
import { FormDialog } from "../components/dialog.tsx";
import { LeaveGuard } from "../components/leave-guard.tsx";
import { Menu, MenuItem, MenuSeparator } from "../components/menu.tsx";
import { Alert, Loading, LoadFailed, Notice } from "../components/states.tsx";
import { toasts } from "../components/toasts.tsx";
import { usePreviewRoom } from "../components/use-width.ts";
import { useExplain } from "../errors.ts";
import { nameOf, useDescribe } from "../fields/describe.ts";
import { FieldList } from "../fields/edit.tsx";
import { byPath, EditingProvider, problemsOf, type Editing } from "../fields/editing.ts";
import type { Values } from "../fields/values.ts";
import { formatMoment } from "../format/dates.ts";
import { BackLink, Page } from "../layout/page.tsx";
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
import { entryQuery, refreshLists } from "./data.ts";
import { Draft, keyFor, partsOf, seoKey, shared, type Opened, type Seo } from "./draft.ts";
import { Languages } from "./languages.tsx";
import { OtherLanguage } from "./other-language.tsx";
import { PageBeside } from "./page-beside.tsx";
import { PublishPanel } from "./publish-panel.tsx";
import { Sharing } from "./sharing.tsx";
import { fits } from "./shown.ts";
import { EntryMark } from "./state.tsx";
import { stepError, useSteps, type Step } from "./use-publish.ts";
import { Versions } from "./versions.tsx";

interface EntryPageProps {
  collection: string;
  id: string;
  /** Nobody has saved it yet, so there is nothing to read. */
  isNew: boolean;
}

export function EntryPage({ collection: name, id, isNew }: EntryPageProps) {
  const collection = useCollection(name);
  // The page stays the same when a new entry is saved for the first time.
  const [startedNew] = useState(isNew);
  const query = useQuery({ ...entryQuery(name, id), enabled: collection !== undefined && !isNew });
  if (!collection || (collection.made !== "content" && collection.made !== "single"))
    return <NotFound />;
  if (query.data || startedNew)
    return <Entry collection={collection} id={id} opened={query.data} isNew={isNew} />;
  if (query.error instanceof StaffRefusal && query.error.code === "not_found") return <NotFound />;
  return (
    <Page title={collection.label} width="text">
      {query.error ? (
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

/** What the fields of a new entry start with. */
const startOf = (fields: Fields, languages: readonly string[]): Values =>
  Object.fromEntries(
    Object.entries(fields).flatMap(([name, field]): [string, Json][] => {
      if (!("default" in field) || field.default === undefined) return [];
      const value = field.default;
      return languages.map((language) => [keyFor(fields, name, language), value]);
    }),
  );

const noSeo: Seo = { title: null, description: null, image: null };
const besideKey = "pakshi.studio.page-beside";

function Entry({ collection, id, opened, isNew }: EntryProps) {
  const { t } = useTranslation();
  const { languages } = useSite();
  const clock = useClock();
  const client = useQueryClient();
  const navigate = useNavigate();
  const explain = useExplain();
  const describe = useDescribe();
  const languageName = useSiteLanguageName();
  const hasPreviewRoom = usePreviewRoom();
  const { name, fields, path, showIf, label, made } = collection;
  const entry = { collection: name, id };
  const form = useRef<HTMLDivElement>(null);
  const [language, setLanguage] = useState<string>(languages[0]);
  const [compared, setCompared] = useState<string>();
  const [open, setOpen] = useState<"versions" | "delete" | "offline">();
  const [isBeside, setIsBeside] = useState(() => localStorage.getItem(besideKey) !== "no");
  const [tries, setTries] = useState(0);
  /** What it said when somebody last tried to publish it. */
  const [tried, setTried] = useState<Values>({});

  const [draft] = useState(
    () =>
      new Draft(
        {
          client: api,
          collection: name,
          id,
          fields,
          start: startOf(fields, languages),
          firstLanguage: languages[0],
          onSaved: () => {
            refreshLists(client).catch(reportError);
            client
              .invalidateQueries({ queryKey: entryQuery(name, id).queryKey })
              .catch(reportError);
          },
        },
        opened ?? null,
      ),
  );
  const { saved, edits, state, isSaving, error, clash } = useSyncExternalStore(
    draft.subscribe,
    draft.read,
  );
  useEffect(() => {
    if (opened) draft.receive(opened);
  }, [draft, opened]);
  useEffect(() => {
    // A phone can throw a page away as soon as it is out of sight.
    const save = () => {
      if (document.visibilityState === "hidden") draft.save().catch(reportError);
    };
    document.addEventListener("visibilitychange", save);
    return () => {
      document.removeEventListener("visibilitychange", save);
      draft.stop();
    };
  }, [draft]);

  const isSaved = state !== null;
  useEffect(() => {
    if (!isNew || !isSaved) return;
    navigate({
      to: "/content/$collection/$id",
      params: { collection: name, id },
      search: {},
      replace: true,
      ignoreBlocker: true,
    }).catch(reportError);
  }, [isNew, isSaved, navigate, name, id]);

  const steps = useSteps(draft, entry);
  const refused = stepError(steps.error);
  const now = { ...saved, ...edits };
  const problems = problemsOf(refused, ({ field, language: where }) => {
    const key = keyFor(fields, field, where ?? languages[0]);
    return isSame(now[key], tried[key]);
  });
  const valuesIn = (one: string): Values =>
    Object.fromEntries(
      Object.keys(fields).map((field) => [field, now[keyFor(fields, field, one)] ?? null]),
    );
  const values = valuesIn(language);
  const visible = Object.entries(fields).filter(
    ([field]) => !showIf[field] || fits(showIf[field], values),
  );
  const isAddress = ([, { kind }]: (typeof visible)[number]) => kind === "slug";
  // Few people change a web address, so it comes after everything that they write.
  const shown = [...visible.filter((one) => !isAddress(one)), ...visible.filter(isAddress)];
  /** The address that the page has now, for one that Pakshi made from the title. */
  const addresses = Object.fromEntries(
    (opened?.addresses ?? [])
      .filter((one) => one.isCurrent && (one.language ?? language) === language)
      .map(({ field, slug }): [string, Json] => [field, values[field] ?? slug]),
  );
  const titles = opened?.titles ?? [];
  const titleField = Object.entries(fields).find(([, field]) => field.kind === "text");
  const ownTitle = titleField && describe(titleField[1], values[titleField[0]], titles);
  const title =
    made === "single"
      ? label
      : ownTitle || (isSaved ? t("fields.untitled") : t("content.newIn", { label }));

  const editing: Editing = {
    collection: name,
    area: "content",
    language,
    titles,
    problems: byPath(problems.filter((one) => (one.language ?? language) === language)),
    tries,
    readOnly: false,
    attach: draft.attach,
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

  const preview = useMutation({
    mutationFn: async (tab: Window | null) => {
      try {
        if (!(await draft.save({ isForced: true }))) throw new Error();
        const { url } = await api.call("content.preview", { ...entry, language });
        if (tab) tab.location.href = url;
      } catch (problem) {
        tab?.close();
        throw problem;
      }
    },
    onError: (problem) => {
      if (problem instanceof StaffRefusal)
        toasts.add({
          type: "error",
          title: t("preview.unfinished"),
          description: explain(problem),
        });
    },
  });

  const published = state?.published.map((one) => one.language) ?? [];
  const isOnline = published.length > 0;
  const isEdited = draft.isUnsaved || !isOnline || Boolean(state?.changed.length);
  const beside = hasPreviewRoom && isBeside && path !== null;
  const setBeside = (next: boolean) => {
    localStorage.setItem(besideKey, next ? "yes" : "no");
    setIsBeside(next);
  };
  // Changes to what is online go out where it is online. Only a new language is a question.
  const isClear = languages.length === 1 || published.includes(language);
  const publishButton = (
    <Button
      variant="primary"
      pending={steps.isPending && steps.variables.kind === "publish"}
      disabled={clash !== null || (isClear && !isEdited)}
      {...(isClear && {
        onClick: () => start({ kind: "publish", languages: isOnline ? published : languages }),
      })}
    >
      {t(isOnline && isEdited ? "content.publishChanges" : "content.publish")}
    </Button>
  );
  const panel = { state, language, pending: steps.isPending, onStep: start };

  return (
    <div className={clsx(beside && "grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)]")}>
      <title>{title}</title>
      <div className="min-w-0 [--bar-height:4rem] lg:[--bar-height:4.25rem]">
        {/* On a phone, only the buttons stay in view. */}
        <header className="lg:border-line lg:bg-paper max-lg:contents lg:sticky lg:top-0 lg:z-20 lg:border-b lg:px-12 lg:py-3">
          <div className="max-lg:contents lg:flex lg:min-h-11 lg:max-w-[46rem] lg:items-center lg:justify-between lg:gap-6">
            <div className="min-w-0 max-lg:px-5 max-lg:pt-3 max-lg:sm:px-8">
              {made === "content" && (
                <BackLink
                  to={{ to: "/content/$collection", params: { collection: name } }}
                  label={label}
                />
              )}
              <p className="flex flex-wrap items-baseline gap-x-4 text-sm max-lg:min-h-7 max-lg:pt-1">
                <EntryMark state={state} />
                <output className="text-muted">
                  {isSaving
                    ? t("saving.now")
                    : error
                      ? null
                      : draft.isUnsaved
                        ? t("saving.soon")
                        : isSaved && t("saving.done")}
                </output>
              </p>
            </div>
            <div className="max-lg:border-line max-lg:bg-paper flex shrink-0 items-center gap-2 max-lg:sticky max-lg:top-0 max-lg:z-20 max-lg:border-b max-lg:px-5 max-lg:py-2.5 max-lg:sm:px-8">
              {path !== null &&
                (hasPreviewRoom ? (
                  !beside && (
                    <Button icon={<PanelRight aria-hidden />} onClick={() => setBeside(true)}>
                      {t("preview.beside")}
                    </Button>
                  )
                ) : (
                  <Button
                    icon={<ExternalLink aria-hidden />}
                    pending={preview.isPending}
                    onClick={() => preview.mutate(openTab())}
                  >
                    <span className="max-sm:sr-only">{t("preview.open")}</span>
                  </Button>
                ))}
              <PublishPanel
                {...panel}
                kind="schedule"
                trigger={
                  <Button icon={<CalendarClock aria-hidden />} disabled={clash !== null}>
                    {t("content.later")}
                  </Button>
                }
              />
              {isClear ? (
                publishButton
              ) : (
                <PublishPanel {...panel} kind="publish" trigger={publishButton} />
              )}
              {isSaved && (
                <Menu
                  align="end"
                  trigger={
                    <IconButton label={t("common.more")}>
                      <Ellipsis aria-hidden />
                    </IconButton>
                  }
                >
                  {path !== null && hasPreviewRoom && (
                    <MenuItem onClick={() => preview.mutate(openTab())}>
                      <ExternalLink aria-hidden />
                      {t("preview.newTab")}
                    </MenuItem>
                  )}
                  <MenuItem onClick={() => setOpen("versions")}>
                    <History aria-hidden />
                    {t("versions.title")}
                  </MenuItem>
                  {isOnline && (
                    <MenuItem onClick={() => setOpen("offline")}>
                      <EyeOff aria-hidden />
                      {t("content.takeOffline")}
                    </MenuItem>
                  )}
                  {collection.can.delete && made === "content" && (
                    <>
                      <MenuSeparator />
                      <MenuItem onClick={() => setOpen("delete")}>
                        <Trash2 aria-hidden />
                        {t("common.delete")}
                      </MenuItem>
                    </>
                  )}
                </Menu>
              )}
            </div>
          </div>
        </header>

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
                  <Button
                    pending={steps.isPending && steps.variables.kind === "unschedule"}
                    onClick={() => start({ kind: "unschedule" })}
                  >
                    {t("content.dontPublish")}
                  </Button>
                }
              >
                {t("content.goesOnline", {
                  when: formatMoment(state.scheduled.at, clock),
                  count: languages.length,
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
              (refused instanceof StaffRefusal && refused.problems.length > 0 ? (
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
                const place = partsOf(key);
                const field = place.name ? fields[place.name] : ({ kind: "text" } as const);
                if (!field) return [];
                const what = place.name ? nameOf(place.name, field) : t("sharing.title");
                const inLanguage =
                  place.language === shared || languages.length === 1
                    ? ""
                    : ` (${languageName(place.language)})`;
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
          {languages.length > 1 && (
            <Languages
              value={language}
              compared={compared}
              state={state}
              problems={problems}
              onChange={setLanguage}
              onCompare={setCompared}
            />
          )}
          <EditingProvider value={editing}>
            {/* Another language is another text, so nothing of a field may stay. */}
            <div key={language} className="grid grid-cols-1 gap-6">
              {shown.map(([field, definition]) => {
                const key = keyFor(fields, field, language);
                const isTranslated = !key.startsWith(`${shared}/`);
                const input = (
                  <FieldList
                    fields={{ [field]: definition }}
                    values={{ ...values, ...addresses }}
                    onChange={(_name, value) => draft.change(key, value)}
                  />
                );
                return compared && compared !== language && isTranslated ? (
                  <OtherLanguage
                    key={field}
                    language={compared}
                    field={definition}
                    value={valuesIn(compared)[field]}
                    titles={titles}
                    onCopy={(value) => draft.change(key, value)}
                  >
                    {input}
                  </OtherLanguage>
                ) : (
                  <div key={field}>{input}</div>
                );
              })}
            </div>
          </EditingProvider>
          {path !== null && (
            <>
              <Sharing
                key={language}
                // SAFETY: `flatten` and `Sharing` are the only ones to write this key.
                seo={(now[seoKey(language)] as Seo | undefined) ?? noSeo}
                fallback={
                  opened?.languages.find((one) => one.language === language)?.seoFromEntry ?? noSeo
                }
                readOnly={false}
                onChange={(seo) => draft.change(seoKey(language), seo)}
              />
              <Addresses entry={entry} addresses={opened?.addresses ?? []} />
            </>
          )}
        </div>
      </div>
      {beside && (
        <PageBeside
          entry={entry}
          language={language}
          state={state}
          path={path}
          onClose={() => setBeside(false)}
        />
      )}

      {open === "versions" && (
        <Versions
          entry={entry}
          isChanged={isEdited}
          pending={
            steps.isPending && steps.variables.kind === "restore"
              ? steps.variables.number
              : undefined
          }
          onRestore={(number) => start({ kind: "restore", number }, () => setOpen(undefined))}
          onClose={() => setOpen(undefined)}
        />
      )}
      {open === "offline" && (
        <FormDialog
          title={t("content.offlineTitle")}
          description={t("content.offlineHelp")}
          action={t("content.takeOffline")}
          pending={steps.isPending}
          onClose={() => setOpen(undefined)}
          onSubmit={() =>
            start({ kind: "unpublish", languages: published }, () => setOpen(undefined))
          }
        />
      )}
      {open === "delete" && state && (
        <DeleteEntry
          entry={{ ...entry, revision: state.revision }}
          title={title}
          onClose={() => setOpen(undefined)}
        />
      )}
      <LeaveGuard isUnsaved={async () => !(await draft.save())} warns={draft.isUnsaved} />
    </div>
  );
}

const focusFirst = (within: HTMLElement | null) => {
  const first = within?.querySelector<HTMLElement>("[aria-invalid='true'], [data-invalid]");
  first?.focus({ preventScroll: true });
  first?.scrollIntoView({ block: "center" });
};

/** It has to open while the person's press still counts, and gets its address later. */
function openTab() {
  const tab = window.open("", "_blank");
  if (tab) tab.opener = null;
  return tab;
}

interface DeleteEntryProps {
  entry: { collection: string; id: string; revision: string };
  title: string;
  onClose: () => void;
}

function DeleteEntry({ entry, title, onClose }: DeleteEntryProps) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const navigate = useNavigate();
  const explain = useExplain();
  const remove = useMutation({
    mutationFn: () => api.call("content.delete", entry),
    onSuccess: async () => {
      toasts.add({ title: t("common.deleted") });
      await navigate({
        to: "/content/$collection",
        params: { collection: entry.collection },
        ignoreBlocker: true,
      });
      await refreshLists(client);
    },
  });
  return (
    <FormDialog
      title={t("common.deleteTitle", { title })}
      description={t("content.deleteHelp")}
      action={t("common.delete")}
      danger
      pending={remove.isPending}
      problem={remove.error ? explain(remove.error) : undefined}
      onClose={onClose}
      onSubmit={() => remove.mutate()}
    />
  );
}
