import { hiddenFields } from "@repo/definition";
import { Suspense, type ReactNode } from "react";

import { FieldList } from "../fields/edit.tsx";
import type { Values } from "../fields/values.ts";
import type { Collection } from "../shell/site.ts";
import { additionsTo } from "../shop/products/additions.tsx";
import { ownPart } from "./differences.tsx";
import { keyFor, readIn, type Draft, type Opened } from "./draft.ts";

/** What an entry says in one language, by the names of its fields. */
export const valuesIn = (fields: Collection["fields"], all: Values, language: string): Values =>
  Object.fromEntries(
    Object.keys(fields).map((name) => [name, readIn(fields, all, name, language)]),
  );

interface EntryFieldsProps {
  collection: Collection;
  id: string;
  draft: Draft;
  /** Of all languages, with what somebody wrote since. */
  all: Values;
  language: string;
  addresses: Opened["addresses"];
  /** What is about the page and isn't in it, such as its text for search engines. */
  children: ReactNode;
}

export function EntryFields({
  collection,
  id,
  draft,
  all,
  language,
  addresses,
  children,
}: EntryFieldsProps) {
  const { name: collectionName, fields, showIf } = collection;
  const values = valuesIn(fields, all, language);
  const hidden = hiddenFields(fields, showIf, (name) => values[name]);
  const visible = Object.entries(fields).filter(([name]) => !hidden.has(name));
  const isAddress = ([, { kind }]: (typeof visible)[number]) => kind === "slug";
  // Few people change a web address, so it comes after everything that they write.
  const shown = [...visible.filter((one) => !isAddress(one)), ...visible.filter(isAddress)];
  // The address that the page has now stands for one that Pakshi made from the title.
  const current = Object.fromEntries(
    addresses
      .filter((one) => one.isCurrent && (one.language ?? language) === language)
      .map(({ field, slug }) => [field, values[field] ?? ownPart(fields[field], slug)]),
  );
  const show = ([name, field]: (typeof shown)[number]) => {
    // Another language is another text, so nothing of a field may stay. What all languages share
    // stays as it is, with a file that is on its way.
    const key = keyFor(fields, name, language);
    const isLocked = "staff" in field && field.staff === "read";
    const Special = isLocked ? undefined : additionsTo(collectionName).fields[name];
    return Special ? (
      <Suspense key={key}>
        <Special
          {...{ id, values, name, field }}
          path={name}
          value={values[name]}
          onChange={(change) => draft.write(name, language, change)}
        />
      </Suspense>
    ) : (
      <FieldList
        key={key}
        fields={{ [name]: field }}
        values={{ ...values, ...current }}
        onChange={(_name, change) => draft.write(name, language, change)}
      />
    );
  };
  return (
    <>
      {shown.map(show)}
      {children}
    </>
  );
}
