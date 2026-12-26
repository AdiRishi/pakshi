import { ask, type Answer, type Question } from "../../api.ts";

export const issuersQuery = ask("invoices.issuers", {});
export const countryQuery = (country: string) => ({
  ...ask("invoices.country", { country }),
  // It only changes with another issuer, which a new form asks for again.
  staleTime: 60_000,
});

export type Issuer = Answer<"invoices.issuers">["issuers"][number];
/** What the law of a country asks for. */
export type Law = Answer<"invoices.country">;
export type IssuerForm = Question<"invoices.save_issuer">["issuer"];
export type Collects = IssuerForm["collects"][number];
