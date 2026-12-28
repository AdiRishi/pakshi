import type { QueryClient } from "@tanstack/react-query";

import { ask, type Answer, type Question } from "../../api.ts";

export const issuersQuery = ask("invoices.issuers", {});
export const countryQuery = (country: string) => ({
  ...ask("invoices.country", { country }),
  // It only changes with another issuer, which a new form asks for again.
  staleTime: 60_000,
});

export type Issuer = Answer<"invoices.issuers">["issuers"][number];
/** The details of an issuer for as long as they counted. */
export type IssuerVersion = Answer<"invoices.issuer_history">[number];
/** What the law of a country asks for. */
export type Law = Answer<"invoices.country">;
export type IssuerForm = Question<"invoices.save_issuer">["issuer"];
export type Collects = IssuerForm["collects"][number];

/** After a change to who issues invoices, or after somebody else made one. */
export const refreshIssuers = (client: QueryClient) =>
  client.invalidateQueries({
    predicate: ({ queryKey }) =>
      String(queryKey[0]).startsWith("invoices.") || queryKey[0] === "attention.list",
  });
