import {
  createStaffClient,
  StaffRefusal,
  type Input,
  type Output,
  type StaffCall,
  type Tag,
} from "@repo/staff-client";
import { queryOptions } from "@tanstack/react-query";
import type { TFunction } from "i18next";

export const api = createStaffClient();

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

const codes = [
  "condition",
  "duplicate",
  "full",
  "in_use",
  "not_allowed",
  "not_found",
  "out_of_range",
  "second_step",
  "signed_out",
  "too_many",
  "invalid",
] as const satisfies readonly StaffRefusal["code"][];

/** What went wrong, for the person who asked. The Runtime writes its own sentences in English. */
export function describeError(t: TFunction, language: string, error: Error) {
  if (!(error instanceof StaffRefusal)) return t("error.connection");
  if (language === "en") return error.message;
  const code = codes.find((known) => known === error.code);
  return code ? t(`refused.${code}`) : t("error.server");
}
