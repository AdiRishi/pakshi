import type { PlaceForm } from "@repo/addresses";
import {
  createStaffClient,
  StaffRefusal,
  type Input,
  type Output,
  type StaffCall,
  type Tag,
} from "@repo/staff-client";
import { queryOptions } from "@tanstack/react-query";
import i18next from "i18next";

import { setLanguage } from "./i18n/index.ts";
import { reloadAsOneself, roleLookedAt } from "./shell/looked-at.ts";

const listeners = new Set<(refusal: StaffRefusal) => void>();
/** Hears about every call that the Runtime refused, whoever asked. */
export function onRefusal(listener: (refusal: StaffRefusal) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

type AskForCode = (refusal: StaffRefusal) => Promise<string | null>;
let askForCode: AskForCode | undefined;
/** Says who asks for the code of the authenticator app. */
export function answerForCode(ask: AskForCode) {
  askForCode = ask;
  return () => {
    askForCode = undefined;
  };
}

export const api = createStaffClient({
  askForCode: async (refusal) => (await askForCode?.(refusal)) ?? null,
  language: () => i18next.language,
  asRole: roleLookedAt,
  onRefusal: (refusal) => {
    for (const listener of listeners) listener(refusal);
  },
});

export type Call = Tag<StaffCall>;
export type Answer<Name extends Call> = Output<StaffCall, Name>;
export type Question<Name extends Call> = Input<StaffCall, Name>;

/** One question to the Runtime, remembered by its name and what it asks for. */
export const ask = <const Name extends Call>(call: Name, input: Question<Name>) =>
  queryOptions({ queryKey: [call, input], queryFn: () => api.call(call, input) });

export const meQuery = queryOptions({
  queryKey: ["staff.me"],
  queryFn: async ({ client }) => {
    try {
      const me = await api.call("staff.me", {});
      // A record can move out of view without changing the reader's assignments.
      if (me.accessRevision !== undefined) {
        for (const operation of ["records.list", "records.open"])
          client.setQueryDefaults([operation], { gcTime: 0, staleTime: 0 });
      }
      // Before anything shows, because it belongs to the person and not to the browser.
      if (me.language && me.language !== i18next.language) await setLanguage(me.language);
      return me;
    } catch (error) {
      if (error instanceof StaffRefusal && error.code === "signed_out") return null;
      // Somebody has deleted the role meanwhile, or taken from them that they may look.
      if (error instanceof StaffRefusal && roleLookedAt() !== null) reloadAsOneself();
      throw error;
    }
  },
  staleTime: 60_000,
});
export type Me = Answer<"staff.me">;

/** What an address needs in a country. The browser keeps it for a while. */
export async function loadPlaceForm(country: string): Promise<PlaceForm> {
  const query = new URLSearchParams({ language: i18next.language });
  const response = await fetch(`/pakshi/addresses/${country}?${query.toString()}`);
  if (!response.ok) throw new Error(`What an address needs in ${country} didn't load.`);
  return response.json();
}
