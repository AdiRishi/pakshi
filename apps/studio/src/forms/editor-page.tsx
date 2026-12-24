import type { Control, Draft, FormSummary } from "@pakshi/staff";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import clsx from "clsx";
import { ChevronRight, Eye, ListStart, Pencil, Plus } from "lucide-react";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";

import { api, can, formsQuery, found } from "../api.ts";
import { Button } from "../components/button.tsx";
import { Dialog, DialogActions } from "../components/dialog.tsx";
import { LeaveGuard } from "../components/leave-guard.tsx";
import { Empty, Loading, LoadFailed } from "../components/states.tsx";
import { toasts } from "../components/toasts.tsx";
import { capitalize, displayName } from "../format.ts";
import { useLanguageName } from "../i18n/index.ts";
import { useSession } from "../session.ts";
import { AddMenu } from "./add-menu.tsx";
import { ChangeList } from "./change-list.tsx";
import { Preview } from "./preview.tsx";
import { blocksSaving } from "./problems.ts";
import { QuestionList } from "./question-list.tsx";
import {
  blankQuestion,
  blankStep,
  endOfStep,
  isQuestion,
  languagesOf,
  shownText,
  suggestId,
  toRows,
  untranslated,
  type Row,
} from "./rows.ts";
import { useFormEditor, type FormEditor } from "./use-form-editor.ts";

/** Wide enough to show the questions and the preview side by side. */
const wide = matchMedia("(min-width: 80rem)");

export function FormEditorPage() {
  const { t } = useTranslation();
  const { form: id } = useParams({ from: "/forms/$form" });
  const forms = useQuery(formsQuery);
  const draft = useQuery({
    queryKey: ["draft", id],
    queryFn: async () => found(await api.forms("draft", { form: id })),
    // The editor owns the draft once it loads. A refetch must never replace unsaved edits.
    staleTime: Infinity,
    gcTime: 0,
  });
  const form = forms.data?.find((item) => item.id === id);
  const failed = [forms, draft].find((query) => query.isError);

  if (form && draft.data) {
    return (
      <Editor key={id} form={form} initial={draft.data} siblings={(forms.data?.length ?? 0) > 1} />
    );
  }
  if (failed?.error) {
    return <LoadFailed error={failed.error} retry={() => failed.refetch()} />;
  }
  if (forms.data && !form) return <Empty title={t("error.notFound")} />;
  return (
    <div className="mx-auto max-w-3xl">
      <Loading rows={5} />
    </div>
  );
}

interface EditorProps {
  form: FormSummary;
  initial: Draft;
  siblings: boolean;
}

function Editor({ form, initial, siblings }: EditorProps) {
  const { t } = useTranslation();
  const session = useSession();
  const editor = useFormEditor(form, initial);
  const canEdit = can(session, "forms.edit");
  const page = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<string>();
  const [checked, setChecked] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [previewing, setPreviewing] = useState(wide.matches);
  const { all: languages, original } = languagesOf(form);
  const [language, setLanguage] = useState(original);
  const { items, problems, missing, dirty, edit } = editor;
  const untranslatedIn = (name: string) =>
    items.reduce((total, item) => total + untranslated(item, name, original), 0);

  /** Marks every problem and moves to the first one, so the author never has to search for it. */
  function showProblems() {
    flushSync(() => {
      setChecked(true);
      setReviewing(false);
      setLanguage(original);
      if (!wide.matches) setPreviewing(false);
      setOpen(items.find(({ key }) => problems.has(key))?.key);
    });
    const field = page.current?.querySelector<HTMLElement>("[aria-invalid='true'], [role='alert']");
    field?.focus();
    field?.scrollIntoView({ block: "center" });
  }

  function save() {
    if (blocksSaving(problems)) showProblems();
    else editor.save();
  }

  function review() {
    if (canEdit && (problems.size || missing.length)) showProblems();
    else setReviewing(true);
  }

  async function publish() {
    const result = await editor.publish();
    setReviewing(false);
    if (result.status === "published") setChecked(false);
    if (result.status === "invalid") setChecked(true);
  }

  /** Opens a new row and puts the author in its first field. */
  function insert(item: Row, index: number) {
    flushSync(() => {
      edit(items.toSpliced(index, 0, item));
      setOpen(item.key);
    });
    const panel = document.getElementById(`row-${item.key}`);
    panel?.scrollIntoView({ block: "nearest" });
    panel?.querySelector("input")?.focus();
  }

  function add(control: Control, index = items.length) {
    const taken = new Set([...items.filter(isQuestion), ...form.questions].map(({ id }) => id));
    insert(blankQuestion(control, suggestId("", taken)), index);
  }

  function restore(id: string, control: Control) {
    const known = form.questions.filter((question) => question.id === id);
    const item = toRows(known, form).find(isQuestion) ?? {
      ...blankQuestion(control, id),
      idFollowsLabel: false,
      required: true,
    };
    insert(item, items.length);
  }

  function remove(item: Row) {
    const index = items.indexOf(item);
    edit(items.toSpliced(index, 1));
    page.current?.focus();
    const step = item.kind === "step";
    const name = shownText(step ? item.title : item.label, original, original);
    const toast = toasts.add({
      title: step
        ? t("forms.step.removed", { step: name || t("forms.step.untitled") })
        : t("forms.removed", { question: name || t("forms.untitled") }),
      actionProps: {
        children: t("common.undo"),
        onClick: () => {
          editor.restoreAt(index, item);
          toasts.close(toast);
        },
      },
    });
  }

  const translating = language !== original;
  const editing = items.filter(isQuestion).find(({ key }) => key === open);
  const gaps = languages.filter((name) => name !== original && untranslatedIn(name) > 0);
  return (
    <div ref={page} tabIndex={-1} className="flex h-full flex-col outline-none">
      <title>{displayName(form.id)}</title>
      <header className="border-line z-20 border-b bg-white">
        <div className={clsx("mx-auto px-5 lg:px-8", !previewing && "max-w-3xl")}>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3 py-4">
            <div className="min-w-0 flex-1 basis-56">
              <div className="flex min-w-0 items-center gap-1.5">
                {siblings && (
                  <>
                    <Link to="/forms" className="text-muted hover:text-ink text-xl tracking-tight">
                      {t("forms.title")}
                    </Link>
                    <ChevronRight aria-hidden className="text-muted size-4 shrink-0" />
                  </>
                )}
                <h1 className="truncate text-xl">{displayName(form.id)}</h1>
              </div>
              <Status form={form} editor={editor} />
            </div>
            <div className="flex flex-wrap gap-2">
              <PreviewToggle previewing={previewing} onChange={setPreviewing} />
              {canEdit && (
                <Button disabled={!dirty} pending={editor.saving} onClick={save}>
                  {t(editor.saving ? "forms.saving" : "forms.save")}
                </Button>
              )}
              {can(session, "forms.publish") && (
                <Button variant="primary" disabled={!editor.changes.length} onClick={review}>
                  {t("forms.review")}
                </Button>
              )}
            </div>
          </div>
          {languages.length > 1 && (
            <Languages
              languages={languages}
              value={language}
              missingIn={untranslatedIn}
              onChange={setLanguage}
            />
          )}
        </div>
      </header>

      <div
        className={clsx(
          "min-h-0 flex-1",
          previewing &&
            "xl:grid xl:grid-cols-[minmax(0,1fr)_25rem] 2xl:grid-cols-[minmax(0,1fr)_30rem]",
        )}
      >
        <div className={clsx("h-full overflow-y-auto", previewing && "max-xl:hidden")}>
          <div className="mx-auto max-w-3xl px-2 pt-4 pb-24 lg:px-5">
            {!canEdit && <p className="text-muted px-3 pb-3">{t("forms.readOnly")}</p>}
            {canEdit && translating && (
              <p className="text-muted px-3 pb-3 text-pretty">
                <TranslationHelp original={original} />
              </p>
            )}
            <Problems
              count={checked ? problems.size : 0}
              missing={missing}
              onRestore={canEdit ? restore : undefined}
            />
            {items.length === 0 && <Empty title={t("forms.empty")} help={t("forms.emptyHelp")} />}
            <QuestionList
              form={form}
              items={items}
              language={language}
              problems={checked ? problems : new Map()}
              open={open}
              onOpen={setOpen}
              onChange={edit}
              onAdd={(control, index) => add(control, endOfStep(items, index))}
              onStartStep={(index) => insert(blankStep(), index)}
              onRemove={remove}
              readOnly={!canEdit}
            />
            {canEdit && !translating && (
              <div className="mt-4 flex flex-wrap gap-2 px-1 lg:px-3">
                <AddMenu
                  controls={form.controls}
                  onAdd={(control) => add(control)}
                  trigger={<Button icon={<Plus aria-hidden />}>{t("forms.add")}</Button>}
                />
                {form.features?.includes("steps") && (
                  <Button
                    icon={<ListStart aria-hidden />}
                    onClick={() => insert(blankStep(), items.length)}
                  >
                    {t("forms.step.add")}
                  </Button>
                )}
              </div>
            )}
          </div>
        </div>
        {previewing && (
          <section
            aria-labelledby="form-preview"
            className="bg-mist border-line h-full overflow-y-auto px-4 pt-4 pb-24 xl:border-l xl:px-5"
          >
            <div className="mx-auto max-w-xl">
              <h2 id="form-preview" className="px-1 pb-1 text-base">
                {t("forms.preview.title")}
              </h2>
              <Preview
                questions={editor.questions}
                locale={language || undefined}
                editing={editing?.id}
              />
            </div>
          </section>
        )}
      </div>

      <Dialog
        size="large"
        open={reviewing && !editor.conflict}
        onClose={() => setReviewing(false)}
        title={t("forms.reviewTitle", { revision: form.revision + 1 })}
        description={t("forms.reviewHelp")}
      >
        <ChangeList changes={editor.changes} />
        {gaps.length > 0 && <TranslationGaps languages={gaps} original={original} />}
        <DialogActions>
          <Button onClick={() => setReviewing(false)}>{t("common.cancel")}</Button>
          <Button
            variant="primary"
            pending={editor.publishing}
            onClick={() => {
              // The editor reports failures itself.
              publish().catch(() => setReviewing(false));
            }}
          >
            {t(editor.publishing ? "forms.publishing" : "forms.publish")}
          </Button>
        </DialogActions>
      </Dialog>
      <Conflict editor={editor} canEdit={canEdit} />
      <LeaveGuard dirty={dirty} help={t("forms.leaveHelp")} />
    </div>
  );
}

interface PreviewToggleProps {
  previewing: boolean;
  onChange: (previewing: boolean) => void;
}

/** The preview sits beside the questions on a wide screen and replaces them on any other. */
function PreviewToggle({ previewing, onChange }: PreviewToggleProps) {
  const { t } = useTranslation();
  if (!previewing) {
    return (
      <Button icon={<Eye aria-hidden />} onClick={() => onChange(true)}>
        <span className="max-sm:sr-only">{t("forms.preview.show")}</span>
      </Button>
    );
  }
  return (
    <Button onClick={() => onChange(false)}>
      <Pencil aria-hidden className="xl:hidden" />
      <span className="max-sm:sr-only xl:hidden">{t("forms.preview.leave")}</span>
      <span className="max-xl:hidden">{t("forms.preview.hide")}</span>
    </Button>
  );
}

interface LanguagesProps {
  languages: readonly string[];
  value: string;
  missingIn: (language: string) => number;
  onChange: (language: string) => void;
}

function Languages({ languages, value, missingIn, onChange }: LanguagesProps) {
  const { t } = useTranslation();
  const languageName = useLanguageName();
  return (
    <fieldset
      aria-label={t("forms.translate.languages")}
      className="-mx-1 flex gap-5 overflow-x-auto px-1"
    >
      {languages.map((language) => {
        const missing = missingIn(language);
        return (
          <button
            key={language}
            type="button"
            aria-pressed={language === value}
            onClick={() => onChange(language)}
            className="text-muted hover:text-ink aria-pressed:border-mint-ink aria-pressed:text-ink flex h-10 shrink-0 items-center gap-2 border-b-2 border-transparent -outline-offset-2 transition-colors duration-150 aria-pressed:font-medium"
          >
            {capitalize(languageName(language))}
            {missing > 0 && (
              <span className="text-beak-ink font-normal">
                {t("forms.translate.count", { count: missing })}
              </span>
            )}
          </button>
        );
      })}
    </fieldset>
  );
}

function TranslationHelp({ original }: { original: string }) {
  const { t } = useTranslation();
  return t("forms.translate.help", { language: useLanguageName()(original) });
}

function TranslationGaps({
  languages,
  original,
}: {
  languages: readonly string[];
  original: string;
}) {
  const { t, i18n } = useTranslation();
  const languageName = useLanguageName();
  return (
    <p className="bg-beak-wash mt-4 rounded-xl p-4 text-pretty">
      {t("forms.translate.gaps", {
        languages: new Intl.ListFormat(i18n.language).format(languages.map(languageName)),
        original: languageName(original),
      })}
    </p>
  );
}

function Status({ form, editor }: { form: FormSummary; editor: FormEditor }) {
  const { t } = useTranslation();
  const { dirty, changes } = editor;
  return (
    <p className="text-muted mt-1 flex flex-wrap items-center gap-x-4">
      <span>{t("forms.live", { revision: form.revision })}</span>
      <output>
        {changes.length
          ? t("forms.pendingChanges", { count: changes.length })
          : t("forms.upToDate")}
      </output>
      {dirty && (
        <button
          type="button"
          onClick={editor.discard}
          className="text-ink decoration-control hover:decoration-ink underline underline-offset-4"
        >
          {t("forms.discard")}
        </button>
      )}
    </p>
  );
}

interface ProblemsProps {
  count: number;
  missing: readonly { id: string; control: Control }[];
  onRestore: ((id: string, control: Control) => void) | undefined;
}

function Problems({ count, missing, onRestore }: ProblemsProps) {
  const { t } = useTranslation();
  if (!count && !missing.length) return null;
  return (
    <div
      role="alert"
      tabIndex={-1}
      className="bg-beak-wash mx-1 mb-3 grid gap-3 rounded-xl p-4 outline-none lg:mx-3"
    >
      {count > 0 && (
        <div>
          <p className="text-beak-ink font-semibold">{t("forms.problems", { count })}</p>
          <p className="mt-0.5">{t("forms.problemsHelp")}</p>
        </div>
      )}
      {missing.map(({ id, control }) => (
        <div key={id} className="flex flex-wrap items-center gap-3">
          <p className="min-w-0 flex-1 basis-60 text-pretty">
            {t("forms.problem.missing", { id, control: t(`forms.control.${control}`) })}
          </p>
          {onRestore && (
            <Button onClick={() => onRestore(id, control)}>{t("forms.restoreMissing")}</Button>
          )}
        </div>
      ))}
    </div>
  );
}

function Conflict({ editor, canEdit }: { editor: FormEditor; canEdit: boolean }) {
  const { t } = useTranslation();
  const { conflict } = editor;
  if (!conflict) return null;
  return (
    <Dialog
      open
      modal="alert"
      onClose={() => {}}
      title={t("forms.conflictTitle")}
      description={t("forms.conflictHelp")}
    >
      {canEdit && (
        <>
          <p className="mt-4 font-medium text-pretty">{t("forms.conflictChanges")}</p>
          <ChangeList changes={conflict.changes} />
        </>
      )}
      <DialogActions>
        <Button onClick={conflict.takeTheirs}>{t("forms.takeTheirs")}</Button>
        {canEdit && (
          <Button variant="primary" pending={editor.saving} onClick={conflict.keepMine}>
            {t("forms.keepMine")}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
