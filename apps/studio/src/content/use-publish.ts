import { StaffRefusal } from "@repo/staff-client";
import { useQueryClient } from "@tanstack/react-query";

import { api } from "../api.ts";
import type { Draft, EntryState } from "./draft.ts";
import { versionsQuery } from "./use-online.ts";

interface OfDraft {
  readonly languages: readonly string[];
  /** The saved text that this person decided about. */
  readonly draftRevision: string;
}

export type Step =
  | ({ kind: "publish" } & OfDraft)
  | ({ kind: "schedule"; at: number } & OfDraft)
  | ({ kind: "ask_review" } & OfDraft)
  | { kind: "unschedule" }
  | { kind: "withdraw_review" }
  | { kind: "send_back"; note: string }
  | { kind: "unpublish"; languages: readonly string[] }
  | { kind: "take_offline_at"; at: number | null }
  | { kind: "set_published_at"; at: number }
  | { kind: "discard" }
  | { kind: "restore"; number: number };

interface Done {
  readonly state: EntryState;
  /** The version that brings back what `discard` replaced. */
  readonly undo?: number;
}

/** Thrown after the page has shown what is in the way of saving. */
export class NotSaved extends Error {}

/** What can happen to an entry as a whole. Everything that is typed is saved first. */
export function useSteps(draft: Draft, entry: { collection: string; id: string }) {
  const client = useQueryClient();

  async function run(step: Step): Promise<Done> {
    if (!(await draft.save({ isForced: true }))) throw new NotSaved();
    const { state } = draft.read();
    if (!state || ("draftRevision" in step && step.draftRevision !== state.draftRevision))
      throw new NotSaved();
    const saved = { ...entry, revision: state.revision };
    switch (step.kind) {
      case "publish":
        return {
          state: await api.call("content.publish", { ...saved, languages: step.languages }),
        };
      case "schedule": {
        const { languages, at } = step;
        return { state: await api.call("content.schedule", { ...saved, languages, at }) };
      }
      case "unschedule":
        return { state: await api.call("content.unschedule", saved) };
      case "ask_review":
        return {
          state: await api.call("content.ask_review", { ...saved, languages: step.languages }),
        };
      case "withdraw_review":
        return { state: await api.call("content.withdraw_review", saved) };
      case "send_back":
        return { state: await api.call("content.send_back", { ...saved, note: step.note }) };
      case "unpublish":
        return {
          state: await api.call("content.unpublish", { ...saved, languages: step.languages }),
        };
      case "take_offline_at":
        return { state: await api.call("content.take_offline_at", { ...saved, at: step.at }) };
      case "set_published_at":
        return { state: await api.call("content.set_published_at", { ...saved, at: step.at }) };
      case "discard":
        return api.call("content.discard", saved);
      case "restore":
        return {
          state: await api.call("content.restore_version", { ...saved, number: step.number }),
        };
    }
  }

  return async (step: Step) => {
    try {
      const done = await run(step);
      if (step.kind === "restore" || step.kind === "discard")
        draft.receive(await api.call("content.open", entry), { isMine: true });
      draft.moveOn(done.state);
      await client.invalidateQueries({ queryKey: versionsQuery(entry).queryKey });
      return done;
    } catch (error) {
      if (error instanceof StaffRefusal && error.code === "condition")
        draft.receive(await api.call("content.open", entry));
      throw error;
    }
  };
}

export type RunStep = ReturnType<typeof useSteps>;
