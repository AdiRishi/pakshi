import type { ContentDraft, Fields } from "@pakshi/staff";
import { useQueries, useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import clsx from "clsx";
import { ChevronRight, Clock, Ellipsis, ExternalLink, EyeOff, History, Trash2 } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";

import { can } from "../api.ts";
import { useClock } from "../clock.ts";
import { Button, buttonClass, IconButton } from "../components/button.tsx";
import { Dialog, DialogActions } from "../components/dialog.tsx";
import { LeaveGuard } from "../components/leave-guard.tsx";
import { Menu, MenuItem } from "../components/menu.tsx";
import { Empty, Loading, LoadFailed } from "../components/states.tsx";
import { toasts } from "../components/toasts.tsx";
import { capitalize, formatMoment } from "../format.ts";
import { useLanguageName } from "../i18n/index.ts";
import { useSession } from "../session.ts";
import { ConflictDialog } from "./conflict-dialog.tsx";
import { entryQuery, historyQuery, unsaved, useConfig, usePlace } from "./data.ts";
import { DeleteDialog } from "./delete-dialog.tsx";
import { changedFields, collectionLabel, titleOf } from "./entries.ts";
import { EntryTitle } from "./entry-title.tsx";
import { FieldList } from "./fields.tsx";
import { HistoryDialog } from "./history-dialog.tsx";
import { decode, encode, sameInputs } from "./inputs.ts";
import { PublishDialog } from "./publish-dialog.tsx";
import { ReferenceField } from "./reference-field.tsx";
import { ScopeProvider } from "./scope.ts";
import { StateDot, StateMark, useEntryState } from "./state-mark.tsx";
import { isTooLate, useEntryEditor, type Step } from "./use-entry-editor.ts";

export function EntryPage() {
  const { t } = useTranslation();
  const place = usePlace();
  const { entry } = useParams({ from: "/content/$collection/$entry" });
  const id = entry === unsaved ? undefined : entry;
  const config = useConfig();
  const session = useSession();
  const navigate = useNavigate();
  const drafts = useQueries({
    queries: config.locales.map((locale) => ({
      ...entryQuery(place?.collection ?? "", entry, locale),
      enabled: place !== undefined && id !== undefined,
    })),
  });

  // Each address gets its own editor, except that a new entry keeps its editor when it is first
  // saved. Anything typed or opened during that save then survives the move to the new address.
  const address = `${place?.collection} ${entry} ${place?.locale}`;
  const [created, setCreated] = useState<string>();
  const [shown, setShown] = useState({ address, editor: 0 });
  if (shown.address !== address) {
    setShown({ address, editor: address === created ? shown.editor : shown.editor + 1 });
    setCreated(undefined);
  }

  function follow({ collection, id: saved, locale }: ContentDraft) {
    setCreated(`${collection} ${saved} ${locale}`);
    navigate({
      to: "/content/$collection/$entry",
      params: { collection, entry: saved },
      search: { locale },
      replace: true,
      ignoreBlocker: true,
    }).catch(reportError);
  }

  function leave() {
    if (!place) return;
    toasts.add({ title: t("content.delete.done") });
    navigate({
      to: "/content/$collection",
      params: { collection: place.collection },
      search: { locale: place.locale },
      replace: true,
      ignoreBlocker: true,
    }).catch(reportError);
  }

  if (!place) return <Empty title={t("error.notFound")} />;
  if (id === undefined && !can(session, "content.edit")) {
    return <Empty title={t("content.createDenied")} help={t("shell.noAccessHelp")} />;
  }
  const current = id === undefined ? undefined : drafts[config.locales.indexOf(place.locale)];
  if (id === undefined || current?.data) {
    return (
      <Editor
        key={shown.editor}
        place={place}
        draft={current?.data ?? undefined}
        drafts={id === undefined ? [] : drafts.flatMap(({ data }) => data ?? [])}
        onCreated={follow}
        onDeleted={leave}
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
  draft: ContentDraft | undefined;
  /** The entry in every language, for its translation states and source text. */
  drafts: readonly ContentDraft[];
  onCreated: (draft: ContentDraft) => void;
  onDeleted: () => void;
}

type Panel = "publish" | "history" | "withdraw" | "delete";

function Editor({ place, draft, drafts, onCreated, onDeleted }: EditorProps) {
  const { t } = useTranslation();
  const { collection, locale } = place;
  // A release can change the fields while this form is open. What is typed belongs to these.
  const [definition] = useState(place.definition);
  const { fields } = definition;
  const config = useConfig();
  const session = useSession();
  const languageName = useLanguageName();
  const [panel, setPanel] = useState<Panel>();
  const editor = useEntryEditor({
    collection,
    definition,
    locale,
    draft,
    deciding: panel !== undefined,
    onCreated,
  });
  /** Nothing is marked until the author tries to save or publish. */
  const [checked, setChecked] = useState<{ goingLive: boolean; attempt: number }>();
  const page = useRef<HTMLDivElement>(null);

  const canEdit = can(session, "content.edit");
  const canPublish = can(session, "content.publish");
  const multilingual = config.locales.length > 1;
  const { inputs, dirty } = editor;
  const names = Object.keys(inputs);
  const shared = multilingual ? names.filter((name) => !inputs[name]?.field.localized) : [];
  const own = names.filter((name) => !shared.includes(name));
  const original = drafts.find((item) => item.locale === config.defaultLocale);
  const pending = editor.doing !== undefined || editor.previewing;
  const blocked = pending || editor.needsReload;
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
    if (editor.isReady(goingLive)) return true;
    showProblems(goingLive);
    return false;
  }

  async function take(step: Step) {
    const change = await editor.perform(step);
    if (isTooLate(change)) return change;
    if (change.status === "invalid") {
      showProblems(step.kind !== "save");
      return change;
    }
    setPanel(undefined);
    if (change.status === "saved") setChecked(undefined);
    return change;
  }

  function attempt(step: Step) {
    // The editor reports failures itself.
    take(step).catch(() => setPanel(undefined));
  }

  function save() {
    if (isReady(false)) attempt({ kind: "save" });
  }

  function preview() {
    if (isReady(false)) editor.preview(() => showProblems(false));
  }

  const saveShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "s" || !(event.metaKey || event.ctrlKey) || event.altKey) return;
    event.preventDefault();
    if (canEdit && dirty && !blocked && !panel && !editor.conflict) save();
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
              <div
                className={clsx("text-muted mt-0.5 flex min-h-5 items-center", dirty && "gap-4")}
              >
                <output>{dirty && t("content.unsaved")}</output>
                {dirty && editor.draft && (
                  <button
                    type="button"
                    disabled={pending}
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
              <div className="max-sm:hidden">
                <Button
                  icon={<ExternalLink aria-hidden />}
                  disabled={blocked}
                  pending={editor.previewing}
                  onClick={preview}
                >
                  {t("content.preview.action")}
                </Button>
              </div>
              {canEdit && (
                <Button
                  disabled={blocked || !dirty}
                  pending={editor.doing === "save"}
                  onClick={save}
                >
                  {t("content.save")}
                </Button>
              )}
              {canPublish && (
                <Button
                  variant="primary"
                  disabled={blocked || !publishable}
                  onClick={() => {
                    if (isReady(true)) setPanel("publish");
                  }}
                >
                  {t("content.review")}
                </Button>
              )}
              <div className={editor.draft ? undefined : "sm:hidden"}>
                <Menu
                  align="end"
                  trigger={
                    <IconButton disabled={blocked} label={t("content.actions")}>
                      <Ellipsis aria-hidden />
                    </IconButton>
                  }
                >
                  <div className="sm:hidden">
                    <MenuItem disabled={blocked} onClick={preview}>
                      <ExternalLink aria-hidden />
                      {t("content.preview.action")}
                    </MenuItem>
                  </div>
                  {editor.draft && (
                    <MenuItem disabled={blocked} onClick={() => setPanel("history")}>
                      <History aria-hidden />
                      {t("content.history.title")}
                    </MenuItem>
                  )}
                  {canPublish && live && (
                    <MenuItem disabled={blocked} onClick={() => setPanel("withdraw")}>
                      <EyeOff aria-hidden />
                      {t("content.withdraw.action")}
                    </MenuItem>
                  )}
                  {canPublish && editor.draft && (
                    <MenuItem disabled={blocked} onClick={() => setPanel("delete")}>
                      <Trash2 aria-hidden />
                      {t("content.delete.action")}
                    </MenuItem>
                  )}
                </Menu>
              </div>
            </div>
          </div>
          {editor.needsReload && (
            <div
              role="alert"
              className="bg-beak-wash mb-4 flex flex-wrap items-center gap-3 rounded-xl p-4"
            >
              <p className="min-w-0 flex-1 basis-48 text-pretty">{t("error.crashHelp")}</p>
              <a
                className={buttonClass()}
                href={location.href}
                target="_blank"
                rel="noreferrer"
                title={t("content.openReference", { entry: title || t("content.untitled") })}
              >
                <ExternalLink aria-hidden />
                {t("error.reload")}
              </a>
            </div>
          )}
          {multilingual && <Languages place={place} drafts={drafts} id={draft?.id} />}
        </div>
      </header>

      <div className="mx-auto grid max-w-3xl grid-cols-1 gap-8 px-5 pt-6 pb-24 lg:px-8">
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
            canPublish={canPublish && (!blocked || editor.doing === "cancel")}
            cancelling={editor.doing === "cancel"}
            onCancel={() => attempt({ kind: "cancel" })}
            place={place}
          />
        )}
        <ScopeProvider
          value={{
            area: "content",
            Reference: ReferenceField,
            locale,
            readOnly: !canEdit || editor.needsReload,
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
            <section
              className={clsx(
                "grid grid-cols-1 gap-6",
                own.length > 0 && "border-line border-t pt-8",
              )}
            >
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
      {panel === "delete" && editor.draft && (
        <DeleteDialog
          editor={editor}
          draft={editor.draft}
          title={title || t("content.untitled")}
          onDeleted={onDeleted}
          onClose={() => setPanel(undefined)}
        />
      )}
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
        return (
          <Link
            key={name}
            to="/content/$collection/$entry"
            params={{ collection, entry: id ?? unsaved }}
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
  const clock = useClock();
  const { fields } = place.definition;
  const { data: history } = useQuery(historyQuery(place.collection, draft.id, place.locale));
  const reviewed = history?.find(({ action }) => action === "schedule");
  const outdated =
    reviewed && !sameInputs(decode(fields, reviewed.data), decode(fields, draft.data));
  return (
    <div className="bg-mist flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl p-4">
      <Clock aria-hidden className="text-muted size-5 shrink-0 max-sm:hidden" />
      <div className="min-w-0 flex-1 basis-64">
        <p className="font-medium">{t("content.goesLive", { when: formatMoment(at, clock) })}</p>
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
