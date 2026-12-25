import {
  createStaffClient,
  StaffCallFailed,
  StaffRefusal,
  type Input,
  type Output,
  type StaffCall,
  type Tag,
} from "@repo/staff-client";
import { queryOptions } from "@tanstack/react-query";
import i18next, { type TFunction } from "i18next";

const listeners = new Set<(refusal: StaffRefusal) => void>();
/** Hears about every call that the Runtime refused, whoever asked. */
export function onRefusal(listener: (refusal: StaffRefusal) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const api = createStaffClient({
  language: () => i18next.language,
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
  queryFn: async () => {
    try {
      return await api.call("staff.me", {});
    } catch (error) {
      if (error instanceof StaffRefusal && error.code === "signed_out") return null;
      throw error;
    }
  },
  staleTime: 60_000,
});
export type Me = Answer<"staff.me">;

/** What went wrong, for the person who asked. The Runtime says why it refused something. */
export function describeError(t: TFunction<"start">, error: Error) {
  if (error instanceof StaffRefusal) return error.message;
  // It answered, so the connection is fine.
  if (error instanceof StaffCallFailed && error.cause === undefined) return t("error.server");
  return t("error.connection");
}
