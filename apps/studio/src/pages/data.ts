import type { PageEntry, Row, Values } from "@pakshi/staff";
import { createContext, use } from "react";
import { z } from "zod/mini";

import { titleOf } from "../content/entries.ts";
import { decode, encode, type Inputs } from "../content/inputs.ts";

const PageContext = createContext<PageEntry | undefined>(undefined);
export const PageProvider = PageContext;

export function usePage() {
  const page = use(PageContext);
  if (!page) throw new Error("This needs a page of a module.");
  return page;
}

export function rowTitle({ fields }: PageEntry, row: Values) {
  return titleOf(fields, row);
}

const Ids = z.catch(
  z.union([
    z.array(z.string()),
    z.pipe(
      z.string(),
      z.transform((id) => [id]),
    ),
  ]),
  [],
);

export function referenceIds(row: Row, name: string) {
  return Ids.parse(row[name]);
}

export function rowInputs({ fields }: Pick<PageEntry, "fields">, row: Row): Inputs {
  return decode(
    fields,
    Object.fromEntries(Object.keys(fields).map((name) => [name, row[name] ?? null])),
  );
}

/** Only what staff changed. A cleared field is sent as `null`. */
export function changesBetween(before: Inputs, after: Inputs): Values {
  const old = encode(before);
  const next = encode(after);
  return Object.fromEntries(
    Object.keys(after).flatMap((name) => {
      const value = next[name] ?? null;
      return JSON.stringify(value) === JSON.stringify(old[name] ?? null) ? [] : [[name, value]];
    }),
  );
}

/** Leaving out a field would bring back its default, so a cleared one is sent as `null`. */
export function newValues(inputs: Inputs): Values {
  const cleared = Object.entries(inputs).flatMap(([name, { field }]) =>
    "default" in field ? [[name, null]] : [],
  );
  return { ...Object.fromEntries(cleared), ...encode(inputs) };
}
