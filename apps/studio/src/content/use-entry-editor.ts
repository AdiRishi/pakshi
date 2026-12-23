import {
  StaffError,
  type Change,
  type ContentDraft,
  type Fields,
  type PreviewGrant,
} from "@pakshi/staff";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api, describeError } from "../api.ts";
import { toasts } from "../components/toasts.tsx";
import { entryQuery, historyQuery, rememberDraft } from "./data.ts";
import { compareDrafts, mergeDrafts, type Difference } from "./entries.ts";
import {
  decode,
  encode,
  findProblems,
  readRejections,
  sameInputs,
  type Inputs,
  type Problems,
} from "./inputs.ts";
import { openPreviewTab } from "./preview.ts";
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
  fields: Fields;
  locale: string;
  /** The entry as last read, or nothing for an entry nobody has saved. */
  draft: ContentDraft | undefined;
}

const none: Problems = new Map();

/** Steps that decide what visitors see apply to the exact version on screen, never to a merge. */
function decide(collection: string, step: Step, { id, locale, version }: ContentDraft) {
  const decision = { id, locale, version };
  switch (step.kind) {
    case "publish":
      return api.content.publish(collection, decision);
    case "withdraw":
      return api.content.withdraw(collection, decision);
    case "cancel":
      return api.content.cancel(collection, decision);
    case "schedule":
      return api.content.schedule(collection, { ...decision, at: step.at });
    case "restore":
      return api.content.restore(collection, { ...decision, revision: step.revision });
    case "save":
    case "merge":
      return undefined;
  }
}

export function useEntryEditor({ collection, fields, locale, draft }: Subject) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [base, setBase] = useState(() => ({ draft, inputs: decode(fields, draft?.data ?? {}) }));
  const [inputs, setInputs] = useState(base.inputs);
  const [seen, setSeen] = useState(draft);
  const [rejections, setRejections] = useState(none);
  const [conflict, setConflict] = useState<Conflict>();
  const dirty = !sameInputs(base.inputs, inputs);

  // Someone else's save replaces what is on screen only while there is nothing here to lose.
  if (draft !== seen) {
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

  async function store(target: ContentDraft | undefined, mine: Inputs, retried = false) {
    const change = await api.content.save(collection, {
      ...(target && { id: target.id, version: target.version }),
      locale,
      data: encode(mine),
    });
    if (change.status === "saved") {
      await rememberDraft(client, change.draft);
      advance(change.draft);
    }
    if (change.status === "invalid") setRejections(readRejections(change.errors));
    if (change.status !== "conflict" || !target) return change;

    const latest = await readLatest(target);
    if (!latest) return { status: "missing" } satisfies Change;
    const theirs = decode(fields, latest.data);
    if (sameInputs(theirs, mine)) {
      advance(latest);
      return { status: "saved", draft: latest } satisfies Change;
    }
    const original = decode(fields, target.data);
    const differences = compareDrafts(original, mine, theirs);
    // Translators often work side by side. Saving another language moves this entry's version
    // without touching anything on this screen.
    const separate = differences.every(
      ({ name, changedBy }) => changedBy === "me" && fields[name]?.localized,
    );
    if (separate && !retried && (await untouchedSince(target))) return store(latest, mine, true);
    setConflict({ latest, theirs, differences });
    return change;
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
        const saved = await store(target, inputs);
        if (saved.status !== "saved") return saved;
        target = saved.draft;
      }
      const decided = await decide(collection, step, target);
      if (!decided) return { status: "saved", draft: target };
      if (decided.status === "saved") {
        await rememberDraft(client, decided.draft);
        if (step.kind === "restore") replace(decided.draft);
        else advance(decided.draft);
      }
      if (decided.status === "invalid") setRejections(readRejections(decided.errors));
      if (decided.status === "conflict") {
        const latest = await readLatest(target);
        if (latest && !dirty) replace(latest);
      }
      return decided;
    },
    onSuccess: (change, step) => {
      if (change.status === "saved") toasts.add({ title: t(`content.done.${step.kind}`) });
      if (change.status === "missing") {
        toasts.add({ type: "error", title: t("content.failed"), description: t("error.missing") });
      }
      if (change.status === "conflict" && step.kind !== "save" && step.kind !== "merge") {
        toasts.add({ type: "error", title: t("content.superseded") });
      }
    },
    onError: (error) => fail(error),
  });

  function fail(error: Error) {
    toasts.add({
      type: "error",
      title: t("content.failed"),
      description: describeError(t, error),
    });
  }

  const previewing = useMutation({
    mutationFn: async (): Promise<PreviewGrant | undefined> => {
      let target = base.draft;
      if (!target || dirty) {
        const saved = await store(target, inputs);
        if (saved.status !== "saved") return undefined;
        target = saved.draft;
      }
      const { id, version } = target;
      return api.content.preview(collection, { id, locale, version });
    },
  });

  /** Opens the tab during the click, because browsers block tabs that open after a wait. */
  function preview() {
    const tab = openPreviewTab(t("content.preview.opening"));
    if (!tab) {
      toasts.add({
        type: "error",
        title: t("content.preview.blocked"),
        description: t("content.preview.blockedHelp"),
      });
      return;
    }
    previewing.mutate(undefined, {
      onSuccess: (grant) => (grant ? tab.show(grant) : tab.close()),
      onError: (error) => {
        tab.close();
        if (error instanceof StaffError && error.status === 409) {
          toasts.add({ type: "error", title: t("content.superseded") });
          if (base.draft) {
            readLatest(base.draft).catch(fail);
          }
        } else if (error instanceof StaffError && error.status === 503) {
          toasts.add({ type: "error", title: t("content.preview.unavailable") });
        } else {
          fail(error);
        }
      },
    });
  }

  function problemsBefore(goingLive: boolean): Problems {
    return new Map([...rejections, ...findProblems(inputs, goingLive)]);
  }

  return {
    draft: base.draft,
    original: base.inputs,
    inputs,
    dirty,
    change,
    discard: () => {
      setInputs(base.inputs);
      setRejections(none);
    },
    problemsBefore,
    perform: perform.mutateAsync,
    doing: perform.isPending ? perform.variables.kind : undefined,
    preview,
    previewing: previewing.isPending,
    conflict,
    takeTheirs: () => conflict && replace(conflict.latest),
  };
}

export type EntryEditor = ReturnType<typeof useEntryEditor>;
