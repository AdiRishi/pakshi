import type { Draft, FormSummary } from "@pakshi/staff";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api, describeError, formsQuery, found } from "../api.ts";
import { toasts } from "../components/toasts.tsx";
import { findProblems, missingQuestions } from "./problems.ts";
import { changesBetween, sameQuestions } from "./questions.ts";
import { isQuestion, settle, toQuestions, toRows, type Row } from "./rows.ts";

export function useFormEditor(form: FormSummary, initial: Draft) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [base, setBase] = useState(initial);
  const [items, setItems] = useState(() => toRows(initial.questions, form));
  const [rejections, setRejections] = useState<ReadonlyMap<string, string>>(new Map());
  const [conflict, setConflict] = useState<Draft>();

  const questions = toQuestions(items, form);
  const problems = findProblems(form, items);
  // A draft has no place for a step without questions, so comparing drafts would miss it.
  const dirty =
    !sameQuestions(base.questions, questions) ||
    problems.values().some((found) => found.some(({ kind }) => kind === "stepEmpty"));
  for (const { key, id } of items.filter(isQuestion)) {
    const reason = rejections.get(id.trim());
    if (reason) problems.set(key, [...(problems.get(key) ?? []), { kind: "server", reason }]);
  }

  function edit(next: Row[]) {
    setItems(next);
    setRejections(new Map());
  }

  /** Undo can run after later edits, so it reads the latest questions instead of a stale copy. */
  function restoreAt(index: number, item: Row) {
    setItems((current) => current.toSpliced(index, 0, item));
  }

  function adopt(draft: Draft, live = form.questions) {
    setBase(draft);
    setConflict(undefined);
    if (sameQuestions(draft.questions, questions)) {
      setItems((current) => settle(current, items, live));
    } else {
      edit(toRows(draft.questions, { ...form, questions: live }));
    }
  }

  async function resolveConflict() {
    const latest = found(await api.forms("draft", { form: form.id }));
    await client.query({ ...formsQuery, staleTime: 0 });
    if (sameQuestions(latest.questions, questions)) adopt(latest);
    else setConflict(latest);
  }

  async function store(version: number) {
    const result = found(await api.forms("saveDraft", { form: form.id, version, questions }));
    if (result.status === "saved") adopt(result.draft);
    else await resolveConflict();
    return result;
  }

  const save = useMutation({
    mutationFn: store,
    onSuccess: (result) => result.status === "saved" && toasts.add({ title: t("forms.saved") }),
    onError: (error) =>
      toasts.add({
        type: "error",
        title: t("forms.saveFailed"),
        description: describeError(t, error),
      }),
  });

  const publish = useMutation({
    mutationFn: async () => {
      let version = base.version;
      if (dirty) {
        const saved = await store(version);
        if (saved.status === "conflict") return saved;
        version = saved.draft.version;
      }
      const result = found(await api.forms("publish", { form: form.id, version }));
      if (result.status === "invalid") {
        setRejections(new Map(Object.entries(result.errors)));
        return result;
      }
      if (result.status === "conflict") {
        await resolveConflict();
        return result;
      }
      adopt(found(await api.forms("draft", { form: form.id })), result.form.questions);
      return result;
    },
    onSuccess: (result) => {
      if (result.status === "published") {
        client.setQueryData(formsQuery.queryKey, (forms) =>
          forms?.map((item) => (item.id === form.id ? { ...item, ...result.form } : item)),
        );
        toasts.add({ title: t("forms.published", { revision: result.form.revision }) });
      }
      if (result.status === "conflict") {
        toasts.add({ type: "error", title: t("forms.superseded") });
      }
    },
    onError: (error) =>
      toasts.add({
        type: "error",
        title: t("forms.publishFailed"),
        description: describeError(t, error),
      }),
  });

  return {
    items,
    questions,
    edit,
    restoreAt,
    dirty,
    problems,
    missing: missingQuestions(form, items),
    changes: changesBetween(form.questions, questions),
    save: () => save.mutate(base.version),
    saving: save.isPending,
    publish: publish.mutateAsync,
    publishing: publish.isPending,
    discard: () => edit(toRows(base.questions, form)),
    conflict: conflict && {
      changes: changesBetween(conflict.questions, questions),
      keepMine: () => save.mutate(conflict.version),
      takeTheirs: () => adopt(conflict),
    },
  };
}

export type FormEditor = ReturnType<typeof useFormEditor>;
