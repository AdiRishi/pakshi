import type { Change, ContentDraft } from "@pakshi/staff";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api, describeError } from "../api.ts";
import { toasts } from "../components/toasts.tsx";
import {
  entryQuery,
  forgetEntry,
  historyQuery,
  rememberDraft,
  type ContentCollection,
} from "./data.ts";
import { compareDrafts, mergeDrafts, settleConflict, type Difference } from "./entries.ts";
import {
  decode,
  editable,
  encode,
  findProblems,
  newInputs,
  readRejections,
  sameInputs,
  type Inputs,
  type Problems,
} from "./inputs.ts";
import { openPreviewTab, type PreviewTab } from "./preview.ts";
import type { Amend } from "./scope.ts";

export type Step =
  | { kind: "save" | "publish" | "withdraw" | "cancel" }
  | { kind: "schedule"; at: number }
  | { kind: "restore"; revision: string }
  | { kind: "merge"; keepMine: ReadonlySet<string> };

interface Conflict {
  latest: ContentDraft;
  theirs: Inputs;
  differences: Difference[];
}

interface Subject {
  collection: string;
  definition: ContentCollection;
  locale: string;
  /** The entry as last read, or nothing for an entry nobody has saved. */
  draft: ContentDraft | undefined;
  /** Holds the version on screen while the author decides something about it. */
  deciding: boolean;
  /** Runs once, as soon as a new entry has an ID. */
  onCreated: (draft: ContentDraft) => void;
}

const none: Problems = new Map();

/** The site's fields are different now, so this tab can no longer save or publish. */
class OutdatedForm extends Error {}

/** The chosen time can pass between opening the dialog and the server's answer. */
export function isTooLate(change: Change) {
  return change.status === "invalid" && change.errors["at"] === "schedule";
}

/** The fields on screen, which the site checks against its own before it changes anything. */
interface Form {
  collection: string;
  fieldsVersion: string;
}

/** Steps that decide what visitors see apply to the exact version on screen, never to a merge. */
function decide(form: Form, step: Step, { id, locale, version }: ContentDraft) {
  const decision = { ...form, id, locale, version };
  switch (step.kind) {
    case "publish":
    case "withdraw":
    case "cancel":
      return api.content(step.kind, decision);
    case "schedule":
      return api.content("schedule", { ...decision, at: step.at });
    case "restore":
      return api.content("restore", { ...decision, revision: step.revision });
    case "save":
    case "merge":
      return undefined;
  }
}

export function useEntryEditor({
  collection,
  definition,
  locale,
  draft,
  deciding,
  onCreated,
}: Subject) {
  const { fields, fieldsVersion } = definition;
  const form = { collection, fieldsVersion };
  const { t } = useTranslation();
  const client = useQueryClient();
  const [base, setBase] = useState(() => ({
    draft,
    inputs: draft ? decode(fields, draft.data) : newInputs(fields),
  }));
  const [inputs, setInputs] = useState(base.inputs);
  const [seen, setSeen] = useState(draft);
  const [rejections, setRejections] = useState(none);
  const [conflict, setConflict] = useState<Conflict>();
  const [needsReload, setNeedsReload] = useState(false);
  const dirty = !sameInputs(base.inputs, inputs);

  // Someone else's save replaces what is on screen only while there is nothing here to lose.
  if (draft !== seen && !deciding && !needsReload) {
    setSeen(draft);
    if (draft && draft.version !== base.draft?.version && !dirty) replace(draft);
  }

  function replace(next: ContentDraft) {
    const decoded = decode(fields, next.data);
    setBase({ draft: next, inputs: decoded });
    setInputs((current) => (sameInputs(current, decoded) ? current : decoded));
    setRejections(none);
    setConflict(undefined);
  }

  /** Moves to a newer version and leaves anything typed since the request alone. */
  function advance(next: ContentDraft) {
    setBase({ draft: next, inputs: decode(fields, next.data) });
    setRejections(none);
    setConflict(undefined);
  }

  function change(name: string, amend: Amend) {
    setInputs((current) => {
      const input = current[name];
      return input ? { ...current, [name]: amend(input) } : current;
    });
    setRejections(
      (current) =>
        new Map([...current].filter(([path]) => path !== name && !path.startsWith(`${name}.`))),
    );
  }

  async function untouchedSince(previous: ContentDraft) {
    const revisions = await client.query({
      ...historyQuery(collection, previous.id, locale),
      staleTime: 0,
    });
    return !revisions.some(
      ({ action, createdAt }) =>
        createdAt > previous.updatedAt && (action === "save" || action === "restore"),
    );
  }

  async function store(
    target: ContentDraft | undefined,
    mine: Inputs,
    { publishing = false, retried = false } = {},
  ): Promise<Change> {
    const change = await api.content("save", {
      ...form,
      ...(target && { id: target.id, version: target.version }),
      locale,
      data: encode(editable(mine)),
    });
    if (change.status === "changed") throw new OutdatedForm();
    if (change.status === "saved") {
      await rememberDraft(client, change.draft);
      advance(change.draft);
      if (!target) onCreated(change.draft);
    }
    if (change.status === "invalid") reject(change.errors);
    if (change.status !== "conflict" || !target) return change;

    const latest = await readLatest(target);
    if (!latest) return { status: "missing" };
    const theirs = decode(fields, latest.data);
    const differences = compareDrafts(decode(fields, target.data), mine, theirs);
    switch (settleConflict(fields, differences, publishing)) {
      case "adopt":
        advance(latest);
        return { status: "saved", draft: latest };
      case "review":
        advance(latest);
        return change;
      case "retry":
        if (!retried && (await untouchedSince(target))) {
          return store(latest, mine, { retried: true });
        }
    }
    setConflict({ latest, theirs, differences });
    return change;
  }

  function isField(path: string) {
    return Object.hasOwn(fields, path.split(".")[0] ?? path);
  }

  /** An error about something other than a field has nowhere to be shown or cleared. */
  function reject(errors: Readonly<Record<string, string>>) {
    setRejections(new Map([...readRejections(errors)].filter(([path]) => isField(path))));
  }

  async function readLatest(target: ContentDraft) {
    const latest = await client.query({
      ...entryQuery(collection, target.id, locale),
      staleTime: 0,
    });
    return latest;
  }

  const perform = useMutation({
    mutationFn: async (step: Step): Promise<Change> => {
      if (step.kind === "merge") {
        if (!conflict) throw new Error("There is no conflict to resolve.");
        const merged = mergeDrafts(inputs, conflict.theirs, step.keepMine);
        setInputs(merged);
        return store(conflict.latest, merged);
      }
      let target = base.draft;
      const ships = step.kind === "publish" || step.kind === "schedule";
      if (step.kind === "save" || !target || (ships && dirty)) {
        const saved = await store(target, inputs, { publishing: ships });
        if (saved.status !== "saved") return saved;
        target = saved.draft;
      }
      const decided = await decide(form, step, target);
      if (!decided) return { status: "saved", draft: target };
      if (decided.status === "changed") throw new OutdatedForm();
      if (decided.status === "saved") {
        await rememberDraft(client, decided.draft);
        if (step.kind === "restore") replace(decided.draft);
        else advance(decided.draft);
      }
      if (decided.status === "invalid" && !isTooLate(decided)) reject(decided.errors);
      if (decided.status === "conflict") {
        const latest = await readLatest(target);
        if (latest && !dirty) replace(latest);
      }
      return decided;
    },
    onSuccess: (change, step) => {
      if (change.status === "saved") toasts.add({ title: t(`content.done.${step.kind}`) });
      explain(change);
      if (change.status === "conflict" && step.kind !== "save" && step.kind !== "merge") {
        toasts.add({ type: "error", title: t("content.superseded") });
      }
    },
    onError: (error) => fail(error),
  });

  /** Says why nothing changed, unless a field or a dialog shows it. */
  function explain(change: Change) {
    if (change.status === "missing")
      toasts.add({ type: "error", title: t("content.failed"), description: t("error.missing") });
    if (
      change.status === "invalid" &&
      !isTooLate(change) &&
      !Object.keys(change.errors).some(isField)
    )
      toasts.add({ type: "error", title: t("content.failed"), description: t("error.server") });
  }

  function fail(error: Error) {
    if (error instanceof OutdatedForm) {
      setConflict(undefined);
      setNeedsReload(true);
      return;
    }
    toasts.add({
      type: "error",
      title: t("content.failed"),
      description: describeError(t, error),
    });
  }

  const previewing = useMutation({
    mutationFn: async ({ tab, onInvalid }: { tab: PreviewTab; onInvalid: () => void }) => {
      let target = base.draft;
      if (!target || dirty) {
        const saved = await store(target, inputs);
        if (saved.status !== "saved") {
          tab.close();
          explain(saved);
          if (saved.status === "invalid") onInvalid();
          return;
        }
        target = saved.draft;
      }
      const { id, version } = target;
      const grant = await api.content("preview", { ...form, id, locale, version });
      if (grant.status === "changed") throw new OutdatedForm();
      if (grant.status === "issued") {
        tab.show(grant);
        return;
      }
      tab.close();
      toasts.add({ type: "error", title: t("content.superseded") });
      await readLatest(target);
    },
    onError: (error, { tab }) => {
      tab.close();
      fail(error);
    },
  });

  const removing = useMutation({
    mutationFn: async ({ id, locale, version }: ContentDraft) => {
      const result = await api.content("delete", { ...form, id, locale, version });
      if (result.status === "changed") throw new OutdatedForm();
      if (result.status === "deleted" || result.status === "missing")
        await forgetEntry(client, collection, id);
      return result;
    },
    onError: fail,
  });

  /** Opens the tab during the click, because browsers block tabs that open after a wait. */
  function preview(onInvalid: () => void) {
    const tab = openPreviewTab(t("content.preview.opening"));
    if (tab) {
      previewing.mutate({ tab, onInvalid });
      return;
    }
    toasts.add({
      type: "error",
      title: t("content.preview.blocked"),
      description: t("content.preview.blockedHelp"),
    });
  }

  function problemsBefore(goingLive: boolean): Problems {
    return new Map([...rejections, ...findProblems(inputs, goingLive)]);
  }

  /** The server judges again on every attempt, so an earlier rejection never blocks the next one. */
  function isReady(goingLive: boolean) {
    return findProblems(inputs, goingLive).size === 0;
  }

  return {
    draft: base.draft,
    original: base.inputs,
    inputs,
    dirty,
    needsReload,
    change,
    discard: () => {
      setInputs(base.inputs);
      setRejections(none);
    },
    problemsBefore,
    isReady,
    perform: perform.mutateAsync,
    doing: perform.isPending ? perform.variables.kind : undefined,
    preview,
    previewing: previewing.isPending,
    remove: removing.mutateAsync,
    removing: removing.isPending,
    conflict,
    takeTheirs: () => conflict && replace(conflict.latest),
  };
}

export type EntryEditor = ReturnType<typeof useEntryEditor>;
