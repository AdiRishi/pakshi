import { hiddenFields, type FieldDefinition } from "@repo/definition";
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

/** What somebody writes, as opposed to what they choose about it, such as its author or photo. */
const isWriting = (field: FieldDefinition) =>
  field.kind === "text"
    ? Boolean(field.multiline)
    : ["richText", "blocks", "list", "group", "transcript"].includes(field.kind);

/** Written from top to bottom, so it gets the room, and its page on the website comes when asked for. */
export function isArticle({ name, made, path, fields }: Collection) {
  const kinds = Object.values(fields).map(({ kind }) => kind);
  return (
    made === "content" &&
    path !== null &&
    kinds.includes("richText") &&
    !kinds.includes("blocks") &&
    !Object.keys(additionsTo(name).fields).length
  );
}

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
  const { name: collectionName, fields, showIf, title } = collection;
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
  if (!isArticle(collection))
    return (
      <>
        {shown.map(show)}
        {children}
      </>
    );
  const isMain = ([name, field]: (typeof shown)[number]) => name === title || isWriting(field);
  return (
    <div className="@container">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-x-8 gap-y-5 @4xl:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-5">
          {shown.filter(isMain).map(show)}
        </div>
        <div className="border-border grid grid-cols-[minmax(0,1fr)] content-start gap-5 @max-4xl:border-t @max-4xl:pt-5 @4xl:border-s @4xl:ps-8">
          {shown.filter((one) => !isMain(one)).map(show)}
          {children}
        </div>
      </div>
    </div>
  );
}
