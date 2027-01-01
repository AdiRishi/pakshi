import { queryOptions, useQuery, type QueryClient } from "@tanstack/react-query";

import { api, ask, type Answer, type Question } from "../api.ts";
import type { Values } from "../fields/values.ts";

export type Person = Answer<"accounts.open">;

/** One page of the list. A new question ends the one before. */
export const peopleQuery = (input: Question<"accounts.list">) =>
  queryOptions({
    queryKey: ["accounts.list", input],
    queryFn: ({ signal }) => api.call("accounts.list", input, { signal }),
  });

export const personQuery = (id: string) => ask("accounts.open", { id });

/** With what belongs to them, which goes when they are deleted. */
const lists = ["accounts.list", "accounts.open", "groups.list", "access.list", "records.list"];

/** After a change, everything that could show the old state is read again. */
export const refreshPeople = (client: QueryClient) =>
  client.invalidateQueries({
    predicate: ({ queryKey }) => lists.some((one) => one === queryKey[0]),
  });

/** Everything that a form can change, whether Pakshi or the site has the field. */
export const valuesOf = ({ values, name, email, phone, language }: Person): Values => ({
  ...values,
  name,
  email,
  phone,
  language,
});

/** What access opens instead of one entry: all of a collection, now and later. */
export const everything = "all";

/** What entries are called, also those in a part of Studio that this person doesn't have. */
export function useTitles(entries: Question<"entries.titles">["entries"]) {
  const { data } = useQuery({ ...ask("entries.titles", { entries }), enabled: entries.length > 0 });
  // An answer leaves out those that are gone, and until there is one nobody knows which.
  return data ?? entries.map((entry) => ({ ...entry, title: "…" }));
}

/** What people call somebody who may never have told the site a name. */
export const nameOfPerson = ({
  name,
  email,
  phone,
  userId,
}: Pick<Person, "name" | "email" | "phone"> & { readonly userId?: string }) =>
  name || email || phone || userId || "";
