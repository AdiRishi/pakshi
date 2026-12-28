import { StaffRefusal } from "@repo/staff-client";
import { useQueryClient } from "@tanstack/react-query";

import { api } from "../api.ts";
import type { Draft } from "./draft.ts";
import { versionsQuery } from "./use-online.ts";

export type Step =
  | { kind: "publish"; languages: readonly string[] }
  | { kind: "schedule"; languages: readonly string[]; at: number }
  | { kind: "unschedule" }
  | { kind: "ask_review"; languages: readonly string[] }
  | { kind: "withdraw_review" }
  | { kind: "send_back"; note: string }
  | { kind: "unpublish"; languages: readonly string[] }
  | { kind: "take_offline_at"; at: number | null }
  | { kind: "set_published_at"; at: number }
  | { kind: "restore"; number: number };

/** Thrown after the page has shown what is in the way of saving. */
export class NotSaved extends Error {}

/** What can happen to an entry as a whole. Everything that is typed is saved first. */
export function useSteps(draft: Draft, entry: { collection: string; id: string }) {
  const client = useQueryClient();

  async function run(step: Step) {
    if (!(await draft.save({ isForced: true }))) throw new NotSaved();
    const { state, news } = draft.read();
    // A colleague's text goes online only after this person has looked at it.
    const goesOut = step.kind === "publish" || step.kind === "schedule";
    if (!state || (goesOut && news)) throw new NotSaved();
    const { revision } = state;
    switch (step.kind) {
      case "publish":
        return api.call("content.publish", { ...entry, languages: step.languages, revision });
      case "schedule": {
        const { languages, at } = step;
        return api.call("content.schedule", { ...entry, languages, at, revision });
      }
      case "unschedule":
        return api.call("content.unschedule", { ...entry, revision });
      case "ask_review":
        return api.call("content.ask_review", { ...entry, languages: step.languages, revision });
      case "withdraw_review":
        return api.call("content.withdraw_review", { ...entry, revision });
      case "send_back":
        return api.call("content.send_back", { ...entry, revision, note: step.note });
      case "unpublish":
        return api.call("content.unpublish", { ...entry, revision, languages: step.languages });
      case "take_offline_at":
        return api.call("content.take_offline_at", { ...entry, revision, at: step.at });
      case "set_published_at":
        return api.call("content.set_published_at", { ...entry, revision, at: step.at });
      case "restore":
        return api.call("content.restore_version", { ...entry, number: step.number, revision });
    }
  }

  return async (step: Step) => {
    try {
      const state = await run(step);
      if (step.kind === "restore")
        draft.receive(await api.call("content.open", entry), { isMine: true });
      draft.moveOn(state);
      await client.invalidateQueries({ queryKey: versionsQuery(entry).queryKey });
    } catch (error) {
      if (error instanceof StaffRefusal && error.code === "condition")
        draft.receive(await api.call("content.open", entry));
      throw error;
    }
  };
}

export type RunStep = ReturnType<typeof useSteps>;
