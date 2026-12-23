import type { Draft, FormSummary } from "@pakshi/staff";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api, describeError, formsQuery } from "../api.ts";
import { toasts } from "../components/toasts.tsx";
import {
  changesBetween,
  editable,
  findProblems,
  missingQuestions,
  sameQuestions,
  trimQuestions,
  type EditableQuestion,
} from "./questions.ts";

export function useFormEditor(form: FormSummary, initial: Draft) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [base, setBase] = useState(initial);
  const [items, setItems] = useState(() => editable(initial.questions));
  const [rejections, setRejections] = useState<ReadonlyMap<string, string>>(new Map());
  const [conflict, setConflict] = useState<Draft>();

  const questions = trimQuestions(items.map(({ question }) => question));
  const dirty = !sameQuestions(trimQuestions(base.questions), questions);
  const problems = findProblems(form, items);
  for (const { key, question } of items) {
    const reason = rejections.get(question.id);
    if (reason) problems.set(key, [...(problems.get(key) ?? []), { kind: "server", reason }]);
  }

  function edit(next: EditableQuestion[]) {
    setItems(next);
    setRejections(new Map());
  }

  /** Undo can run after later edits, so it reads the latest questions instead of a stale copy. */
  function restoreAt(index: number, item: EditableQuestion) {
    setItems((current) => current.toSpliced(index, 0, item));
  }

  function adopt(draft: Draft) {
    setBase(draft);
    setConflict(undefined);
    if (!sameQuestions(draft.questions, questions)) {
      edit(editable(draft.questions));
      return;
    }
    setItems((current) =>
      current.map((item) =>
        item.idFollowsLabel && items.some((saved) => saved.key === item.key)
          ? { ...item, idFollowsLabel: false }
          : item,
      ),
    );
  }

  async function resolveConflict() {
    const latest = await api.draft(form.id);
    await client.query({ ...formsQuery, staleTime: 0 });
    if (sameQuestions(latest.questions, questions)) adopt(latest);
    else setConflict(latest);
  }

  async function store(version: number) {
    const result = await api.saveDraft(form.id, { version, questions });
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
      const result = await api.publish(form.id, version);
      if (result.status === "invalid") {
        setRejections(new Map(Object.entries(result.errors)));
        return result;
      }
      if (result.status === "conflict") {
        await resolveConflict();
        return result;
      }
      adopt(await api.draft(form.id));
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
    discard: () => edit(editable(base.questions)),
    conflict: conflict && {
      changes: changesBetween(conflict.questions, questions),
      keepMine: () => save.mutate(conflict.version),
      takeTheirs: () => adopt(conflict),
    },
  };
}

export type FormEditor = ReturnType<typeof useFormEditor>;
