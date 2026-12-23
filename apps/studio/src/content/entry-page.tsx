import type { ContentDraft, Fields } from "@pakshi/staff";
import { useQueries, useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import clsx from "clsx";
import { ChevronRight, Clock, Ellipsis, ExternalLink, EyeOff, History } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";

import { can } from "../api.ts";
import { Button, IconButton } from "../components/button.tsx";
import { Dialog, DialogActions } from "../components/dialog.tsx";
import { LeaveGuard } from "../components/leave-guard.tsx";
import { Menu, MenuItem } from "../components/menu.tsx";
import { Empty, Loading, LoadFailed } from "../components/states.tsx";
import { formatMoment } from "../format.ts";
import { useLocale } from "../i18n/index.ts";
import { useSession } from "../session.ts";
import { ConflictDialog } from "./conflict-dialog.tsx";
import {
  capitalize,
  entryQuery,
  historyQuery,
  useConfig,
  useLanguageName,
  usePlace,
} from "./data.ts";
import { changedFields, collectionLabel, titleOf } from "./entries.ts";
import { EntryTitle } from "./entry-title.tsx";
import { FieldList } from "./fields.tsx";
import { HistoryDialog } from "./history-dialog.tsx";
import { decode, encode, sameInputs } from "./inputs.ts";
import { PublishDialog } from "./publish-dialog.tsx";
import { ScopeProvider } from "./scope.ts";
import { StateDot, StateMark, useEntryState } from "./state-mark.tsx";
import { useEntryEditor, type Step } from "./use-entry-editor.ts";

export function EntryPage() {
  const { t } = useTranslation();
  const place = usePlace();
  const { entry: id } = useParams({ strict: false });
  const config = useConfig();
  const session = useSession();
  const drafts = useQueries({
    queries: config.locales.map((locale) => ({
      ...entryQuery(place?.collection ?? "", id ?? "", locale),
      enabled: place !== undefined && id !== undefined,
    })),
  });
  if (!place) return <Empty title={t("error.notFound")} />;
  if (id === undefined && !can(session, "content.edit")) {
    return <Empty title={t("content.createDenied")} help={t("shell.noAccessHelp")} />;
  }
  if (id === undefined) return <Editor key={place.locale} place={place} drafts={[]} />;

  const current = drafts[config.locales.indexOf(place.locale)];
  if (current?.data) {
    return (
      <Editor
        key={`${id} ${place.locale}`}
        place={place}
        draft={current.data}
        drafts={drafts.flatMap(({ data }) => data ?? [])}
      />
    );
  }
  if (current?.data === null) {
    return <Empty title={t("error.notFound")} help={t("error.missing")} />;
  }
  if (current?.error) return <LoadFailed error={current.error} retry={() => current.refetch()} />;
  return (
    <div className="mx-auto max-w-3xl">
      <Loading rows={6} />
    </div>
  );
}

interface EditorProps {
  place: NonNullable<ReturnType<typeof usePlace>>;
  /** Missing for an entry nobody has saved. */
  draft?: ContentDraft;
  /** The entry in every language, for its translation states and source text. */
  drafts: readonly ContentDraft[];
}

type Panel = "publish" | "history" | "withdraw";

function Editor({ place, draft, drafts }: EditorProps) {
  const { t } = useTranslation();
  const { collection, definition, locale } = place;
  const { fields } = definition;
  const config = useConfig();
  const session = useSession();
  const navigate = useNavigate();
  const languageName = useLanguageName();
  const editor = useEntryEditor({ collection, fields, locale, draft });
  const [panel, setPanel] = useState<Panel>();
  /** Nothing is marked until the author tries to save or publish. */
  const [checked, setChecked] = useState<{ goingLive: boolean; attempt: number }>();
  const page = useRef<HTMLDivElement>(null);

  const canEdit = can(session, "content.edit");
  const canPublish = can(session, "content.publish");
  const multilingual = config.locales.length > 1;
  const names = Object.keys(fields);
  const shared = multilingual ? names.filter((name) => !fields[name]?.localized) : [];
  const own = names.filter((name) => !shared.includes(name));
  const original = drafts.find((item) => item.locale === config.defaultLocale);
  const { inputs, dirty } = editor;
  const title = titleOf(fields, encode(inputs)) || (original && titleOf(fields, original.data));
  const problems = checked ? editor.problemsBefore(checked.goingLive) : new Map();
  const live = editor.draft?.live;
  const publishable = !live || changedFields(decode(fields, live.data), inputs).length > 0;

  /** Marks every problem and moves to the first one, so the author never has to search for it. */
  function showProblems(goingLive: boolean) {
    flushSync(() => {
      setPanel(undefined);
      setChecked((current) => ({ goingLive, attempt: (current?.attempt ?? 0) + 1 }));
    });
    // A dialog that closes hands the focus back in its own microtask, which must run first.
    queueMicrotask(() => {
      const field = page.current?.querySelector<HTMLElement>(
        "[aria-invalid='true'], [data-problem]",
      );
      field?.focus();
      field?.scrollIntoView({ block: "center" });
    });
  }

  function isReady(goingLive: boolean) {
    if (!editor.problemsBefore(goingLive).size) return true;
    showProblems(goingLive);
    return false;
  }

  async function take(step: Step) {
    const change = await editor.perform(step);
    if (change.status === "invalid") {
      showProblems(step.kind !== "save");
      return;
    }
    setPanel(undefined);
    if (change.status !== "saved") return;
    setChecked(undefined);
    if (!draft) openSaved(change.draft);
  }

  /** The entry has an address once it exists. Its own unsaved flag must not block the way there. */
  function openSaved(saved: ContentDraft) {
    navigate({
      to: "/content/$collection/$entry",
      params: { collection, entry: saved.id },
      search: { locale },
      replace: true,
      ignoreBlocker: true,
    }).catch(reportError);
  }

  function attempt(step: Step) {
    // The editor reports failures itself.
    take(step).catch(() => setPanel(undefined));
  }

  function save() {
    if (isReady(false)) attempt({ kind: "save" });
  }

  const saveShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "s" || !(event.metaKey || event.ctrlKey) || event.altKey) return;
    event.preventDefault();
    if (canEdit && dirty && !editor.doing && !panel) save();
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => saveShortcut(event);
    addEventListener("keydown", onKeyDown);
    return () => removeEventListener("keydown", onKeyDown);
  }, []);

  const count = problems.size;
  return (
    <div ref={page} tabIndex={-1} className="h-full overflow-y-auto outline-none">
      <title>{title || t("content.new")}</title>
      <header className="border-line sticky top-0 z-20 border-b bg-white">
        <div className="mx-auto max-w-3xl px-5 pt-4 lg:px-8">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3 pb-4">
            <div className="min-w-0 flex-1 basis-56">
              <Link
                to="/content/$collection"
                params={{ collection }}
                search={{ locale }}
                className="text-muted hover:text-ink inline-flex items-center gap-1"
              >
                {collectionLabel(config, collection)}
                <ChevronRight aria-hidden className="size-3.5" />
              </Link>
              <h1 className="truncate text-xl">
                {title || (editor.draft ? <EntryTitle draft={editor.draft} /> : t("content.new"))}
              </h1>
              <div className="text-muted mt-0.5 flex min-h-5 items-center gap-4">
                <output>{dirty && t("content.unsaved")}</output>
                {dirty && editor.draft && (
                  <button
                    type="button"
                    onClick={() => {
                      editor.discard();
                      setChecked(undefined);
                    }}
                    className="text-ink decoration-control hover:decoration-ink underline underline-offset-4"
                  >
                    {t("content.discard")}
                  </button>
                )}
                {!dirty &&
                  (editor.draft ? (
                    <StateMark fields={fields} draft={editor.draft} />
                  ) : (
                    t("content.unsavedEntry")
                  ))}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {(editor.draft || canEdit) && (
                <Button
                  icon={<ExternalLink aria-hidden />}
                  pending={editor.previewing}
                  onClick={() => {
                    if (isReady(false)) editor.preview();
                  }}
                >
                  {t("content.preview.action")}
                </Button>
              )}
              {canEdit && (
                <Button disabled={!dirty} pending={editor.doing === "save"} onClick={save}>
                  {t("content.save")}
                </Button>
              )}
              {canPublish && (
                <Button
                  variant="primary"
                  disabled={!publishable}
                  onClick={() => {
                    if (isReady(true)) setPanel("publish");
                  }}
                >
                  {t("content.review")}
                </Button>
              )}
              {editor.draft && (
                <Menu
                  align="end"
                  trigger={
                    <IconButton label={t("content.actions")}>
                      <Ellipsis aria-hidden />
                    </IconButton>
                  }
                >
                  <MenuItem onClick={() => setPanel("history")}>
                    <History aria-hidden />
                    {t("content.history.title")}
                  </MenuItem>
                  {canPublish && live && (
                    <MenuItem onClick={() => setPanel("withdraw")}>
                      <EyeOff aria-hidden />
                      {t("content.withdraw.action")}
                    </MenuItem>
                  )}
                </Menu>
              )}
            </div>
          </div>
          {multilingual && <Languages place={place} drafts={drafts} id={draft?.id} />}
        </div>
      </header>

      <div className="mx-auto grid max-w-3xl gap-8 px-5 pt-6 pb-24 lg:px-8">
        {!canEdit && <p className="text-muted">{t("content.readOnly")}</p>}
        {count > 0 && (
          <div role="alert" className="bg-beak-wash rounded-xl p-4">
            <p className="text-beak-ink font-semibold">{t("content.problems", { count })}</p>
            <p className="mt-0.5">{t("content.problemsHelp")}</p>
          </div>
        )}
        {editor.draft && editor.draft.scheduledAt !== null && (
          <Schedule
            draft={editor.draft}
            at={editor.draft.scheduledAt}
            canPublish={canPublish}
            cancelling={editor.doing === "cancel"}
            onCancel={() => attempt({ kind: "cancel" })}
            place={place}
          />
        )}
        <ScopeProvider
          value={{
            locale,
            readOnly: !canEdit,
            problems,
            attempt: checked?.attempt ?? 0,
            source:
              original && locale !== config.defaultLocale
                ? { locale: config.defaultLocale, inputs: decode(fields, original.data) }
                : undefined,
          }}
        >
          <FieldList inputs={inputs} names={own} onChange={editor.change} />
          {shared.length > 0 && (
            <section className={clsx("grid gap-6", own.length > 0 && "border-line border-t pt-8")}>
              <div>
                <h2 className="text-base">{t("content.sharedTitle")}</h2>
                <p className="text-muted mt-0.5 text-pretty">{t("content.sharedHelp")}</p>
              </div>
              <FieldList inputs={inputs} names={shared} onChange={editor.change} />
            </section>
          )}
        </ScopeProvider>
      </div>

      {panel === "publish" && !editor.conflict && (
        <PublishDialog
          editor={editor}
          title={title || t("content.untitled")}
          locale={locale}
          multilingual={multilingual}
          siblings={drafts.filter((item) => item.locale !== locale)}
          onClose={() => setPanel(undefined)}
          onStep={take}
        />
      )}
      {panel === "history" && editor.draft && (
        <HistoryDialog
          editor={editor}
          collection={collection}
          id={editor.draft.id}
          fields={fields}
          locale={locale}
          onRestore={(revision) => attempt({ kind: "restore", revision })}
          onClose={() => setPanel(undefined)}
        />
      )}
      <Dialog
        open={panel === "withdraw"}
        modal="alert"
        onClose={() => setPanel(undefined)}
        title={t(multilingual ? "content.withdraw.titleIn" : "content.withdraw.title", {
          entry: title || t("content.untitled"),
          language: languageName(locale),
        })}
        description={t(multilingual ? "content.withdraw.helpIn" : "content.withdraw.help")}
      >
        <DialogActions>
          <Button onClick={() => setPanel(undefined)}>{t("common.cancel")}</Button>
          <Button
            variant="danger"
            pending={editor.doing === "withdraw"}
            onClick={() => attempt({ kind: "withdraw" })}
          >
            {t("content.withdraw.action")}
          </Button>
        </DialogActions>
      </Dialog>
      <ConflictDialog editor={editor} locale={locale} />
      <LeaveGuard dirty={dirty} help={t("content.leaveHelp")} />
    </div>
  );
}

interface LanguagesProps {
  place: EditorProps["place"];
  drafts: readonly ContentDraft[];
  id: string | undefined;
}

function Languages({ place: { collection, definition, locale }, drafts, id }: LanguagesProps) {
  const { t } = useTranslation();
  const config = useConfig();
  const languageName = useLanguageName();
  return (
    <nav aria-label={t("content.languages")} className="-mx-1 flex gap-5 overflow-x-auto px-1">
      {config.locales.map((name) => {
        const draft = drafts.find((item) => item.locale === name);
        const current = name === locale;
        const label = (
          <>
            {draft ? (
              <LanguageLabel draft={draft} fields={definition.fields}>
                {capitalize(languageName(name))}
              </LanguageLabel>
            ) : (
              capitalize(languageName(name))
            )}
          </>
        );
        const className = clsx(
          "flex h-10 shrink-0 items-center gap-2 border-b-2 transition-colors duration-150 -outline-offset-2",
          current
            ? "border-mint-ink font-medium text-ink"
            : "border-transparent text-muted hover:text-ink",
        );
        return id === undefined ? (
          <Link
            key={name}
            to="/content/$collection/new"
            params={{ collection }}
            search={{ locale: name }}
            aria-current={current ? "true" : undefined}
            className={className}
          >
            {label}
          </Link>
        ) : (
          <Link
            key={name}
            to="/content/$collection/$entry"
            params={{ collection, entry: id }}
            search={{ locale: name }}
            aria-current={current ? "true" : undefined}
            className={className}
          >
            {label}
          </Link>
        );
      })}
    </nav>
  );
}

interface LanguageLabelProps {
  draft: ContentDraft;
  fields: Fields;
  children: ReactNode;
}

function LanguageLabel({ draft, fields, children }: LanguageLabelProps) {
  const { t } = useTranslation();
  const state = useEntryState(fields, draft);
  const description = t(`content.state.${state}`);
  return (
    <span title={description} className="flex items-center gap-2">
      <StateDot state={state} />
      {children}
      <span className="sr-only">, {description}</span>
    </span>
  );
}

interface ScheduleProps {
  draft: ContentDraft;
  at: number;
  place: EditorProps["place"];
  canPublish: boolean;
  cancelling: boolean;
  onCancel: () => void;
}

/** A schedule publishes the version that was reviewed, so later edits need to be pointed out. */
function Schedule({ draft, at, place, canPublish, cancelling, onCancel }: ScheduleProps) {
  const { t } = useTranslation();
  const locale = useLocale();
  const { fields } = place.definition;
  const { data: history } = useQuery(historyQuery(place.collection, draft.id, place.locale));
  const reviewed = history?.find(({ action }) => action === "schedule");
  const outdated =
    reviewed && !sameInputs(decode(fields, reviewed.data), decode(fields, draft.data));
  return (
    <div className="bg-mist flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl p-4">
      <Clock aria-hidden className="text-muted size-5 shrink-0 max-sm:hidden" />
      <div className="min-w-0 flex-1 basis-64">
        <p className="font-medium">{t("content.goesLive", { when: formatMoment(at, locale) })}</p>
        {outdated && <p className="text-beak-ink text-pretty">{t("content.scheduleOutdated")}</p>}
      </div>
      {canPublish && (
        <Button pending={cancelling} onClick={onCancel}>
          {t("content.cancelSchedule")}
        </Button>
      )}
    </div>
  );
}
