import type { Control, Draft, FormSummary } from "@pakshi/staff";
import { useQuery } from "@tanstack/react-query";
import { Link, useBlocker, useParams } from "@tanstack/react-router";
import { ChevronRight, Plus } from "lucide-react";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";

import { api, can, formsQuery } from "../api.ts";
import { Button } from "../components/button.tsx";
import { Dialog, DialogActions } from "../components/dialog.tsx";
import { Menu, MenuItem } from "../components/menu.tsx";
import { Empty, Loading, LoadFailed } from "../components/states.tsx";
import { toasts } from "../components/toasts.tsx";
import { displayName } from "../format.ts";
import { useSession } from "../session.ts";
import { ChangeList } from "./change-list.tsx";
import { controlIcons } from "./controls.ts";
import { QuestionList } from "./question-list.tsx";
import { blankQuestion, blocksSaving, suggestId, type EditableQuestion } from "./questions.ts";
import { useFormEditor, type FormEditor } from "./use-form-editor.ts";

export function FormEditorPage() {
  const { t } = useTranslation();
  const { form: id } = useParams({ from: "/forms/$form" });
  const forms = useQuery(formsQuery);
  const draft = useQuery({
    queryKey: ["draft", id],
    queryFn: () => api.draft(id),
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
  const { items, problems, missing, dirty, edit } = editor;

  /** Marks every problem and moves to the first one, so the author never has to search for it. */
  function showProblems() {
    flushSync(() => {
      setChecked(true);
      setReviewing(false);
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
    if (result?.status !== "conflict") setReviewing(false);
    if (result?.status === "published") setChecked(false);
    if (result?.status === "invalid") setChecked(true);
  }

  function add(control: Control) {
    const taken = new Set(
      [...items, ...form.questions.map((question) => ({ question }))].map(
        ({ question }) => question.id,
      ),
    );
    const item: EditableQuestion = {
      key: crypto.randomUUID(),
      question: blankQuestion(control, suggestId("", taken)),
      idFollowsLabel: true,
    };
    flushSync(() => {
      edit([...items, item]);
      setOpen(item.key);
    });
    page.current?.querySelector<HTMLElement>(`#question-${item.key} input`)?.focus();
  }

  function restore(id: string, control: Control) {
    const known = form.questions.find((question) => question.id === id);
    const item: EditableQuestion = {
      key: crypto.randomUUID(),
      question: known ?? { ...blankQuestion(control, id), required: true },
      idFollowsLabel: false,
    };
    edit([...items, item]);
    setOpen(item.key);
  }

  function remove(item: EditableQuestion) {
    const index = items.indexOf(item);
    edit(items.toSpliced(index, 1));
    page.current?.focus();
    const toast = toasts.add({
      title: t("forms.removed", { question: item.question.label || t("forms.untitled") }),
      actionProps: {
        children: t("common.undo"),
        onClick: () => {
          editor.restoreAt(index, item);
          toasts.close(toast);
        },
      },
    });
  }

  return (
    <div ref={page} tabIndex={-1} className="h-full overflow-y-auto outline-none">
      <title>{displayName(form.id)}</title>
      <header className="border-line sticky top-0 z-20 border-b bg-white">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-x-6 gap-y-3 px-5 py-4 lg:px-8">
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
      </header>

      <div className="mx-auto max-w-3xl px-2 pt-4 pb-24 lg:px-5">
        {!canEdit && <p className="text-muted px-3 pb-3">{t("forms.readOnly")}</p>}
        <Problems
          count={checked ? problems.size : 0}
          missing={missing}
          onRestore={canEdit ? restore : undefined}
        />
        {items.length === 0 && <Empty title={t("forms.empty")} help={t("forms.emptyHelp")} />}
        <QuestionList
          form={form}
          items={items}
          problems={checked ? problems : new Map()}
          open={open}
          onOpen={setOpen}
          onChange={edit}
          onRemove={remove}
          readOnly={!canEdit}
        />
        {canEdit && <AddQuestion controls={form.controls} onAdd={add} />}
      </div>

      <Dialog
        open={reviewing && !editor.conflict}
        onClose={() => setReviewing(false)}
        title={t("forms.reviewTitle", { revision: form.revision + 1 })}
        description={t("forms.reviewHelp")}
      >
        <ChangeList changes={editor.changes} />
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
      <LeaveGuard dirty={dirty} />
    </div>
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

interface AddQuestionProps {
  controls: readonly Control[];
  onAdd: (control: Control) => void;
}

function AddQuestion({ controls, onAdd }: AddQuestionProps) {
  const { t } = useTranslation();
  return (
    <div className="mt-3 px-1 lg:px-3">
      <Menu trigger={<Button icon={<Plus aria-hidden />}>{t("forms.add")}</Button>}>
        {controls.map((control) => {
          const Icon = controlIcons[control];
          return (
            <MenuItem key={control} onClick={() => onAdd(control)}>
              <Icon aria-hidden />
              {t(`forms.control.${control}`)}
            </MenuItem>
          );
        })}
      </Menu>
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

function LeaveGuard({ dirty }: { dirty: boolean }) {
  const { t } = useTranslation();
  const { status, proceed, reset } = useBlocker({
    shouldBlockFn: () => dirty,
    enableBeforeUnload: () => dirty,
    withResolver: true,
  });
  return (
    <Dialog
      open={status === "blocked"}
      modal="alert"
      onClose={() => reset?.()}
      title={t("forms.leaveTitle")}
      description={t("forms.leaveHelp")}
    >
      <DialogActions>
        <Button onClick={() => proceed?.()}>{t("forms.leave")}</Button>
        <Button variant="primary" onClick={() => reset?.()}>
          {t("forms.stay")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
