import { StaffRefusal } from "@repo/staff-client";
import { useQueryClient } from "@tanstack/react-query";

import { api } from "../api.ts";
import type { Draft } from "./draft.ts";
import { versionsQuery } from "./use-online.ts";

export type Step =
  | { kind: "publish"; languages: readonly string[] }
  | { kind: "schedule"; languages: readonly string[]; at: number }
  | { kind: "unschedule" }
  | { kind: "unpublish"; languages: readonly string[] }
  | { kind: "restore"; number: number };

/** Thrown after the page has shown what is in the way of saving. */
export class NotSaved extends Error {}

/** What can happen to an entry as a whole. Everything that is typed is saved first. */
export function useSteps(draft: Draft, entry: { collection: string; id: string }) {
  const client = useQueryClient();

  async function run(step: Step) {
    if (!(await draft.save({ isForced: true }))) throw new NotSaved();
    const { state } = draft.read();
    if (!state) throw new NotSaved();
    const { revision } = state;
    switch (step.kind) {
      case "publish":
        return api.call("content.publish", { ...entry, languages: step.languages, revision });
      case "schedule": {
        const { languages, at } = step;
        return api.call("content.schedule", { ...entry, languages, at, revision });
      }
      case "unschedule":
        return api.call("content.unschedule", entry);
      case "unpublish":
        return api.call("content.unpublish", { ...entry, languages: step.languages });
      case "restore":
        return api.call("content.restore_version", { ...entry, number: step.number, revision });
    }
  }

  return async (step: Step) => {
    try {
      const state = await run(step);
      if (step.kind === "restore") draft.receive(await api.call("content.open", entry));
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
