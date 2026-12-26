import { labelOf, type FieldDefinition } from "@repo/definition";

import { useDescribe, type Titles } from "../fields/describe.ts";
import { nameOfPerson } from "../people/data.ts";
import type { Collection } from "../shell/site.ts";
import type { Row } from "./columns.tsx";

const most = 2;
const saysItself = new Set<FieldDefinition["kind"]>(["text", "select", "reference", "account"]);

/** What says most about a record beside its title, where there is no room for a table. */
export function useDetails({ fields, columns, title }: Collection, without: readonly string[]) {
  const describe = useDescribe();
  const names = columns.filter((name) => name !== title && !without.includes(name));
  return ({ values, account, title: called }: Row, titles: Titles) => {
    const said = names.flatMap((name) => {
      const field = fields[name];
      const words = field ? describe(field, values[name], titles) : "";
      if (!field || !words || words === called) return [];
      // A number or a yes means nothing without its question.
      return [saysItself.has(field.kind) ? words : `${labelOf(name, field)}: ${words}`];
    });
    return [account ? nameOfPerson(account) : "", ...said].filter(Boolean).slice(0, most);
  };
}
