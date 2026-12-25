import { hiddenFields, productsCollection } from "@repo/definition";
import { lazy, Suspense } from "react";

import type { Titles } from "../fields/describe.ts";
import { FieldList } from "../fields/edit.tsx";
import type { Values } from "../fields/values.ts";
import { loadPart } from "../shell/part.ts";
import type { Collection } from "../shell/site.ts";
import { keyFor, shared, type Draft, type Opened } from "./draft.ts";
import { OtherLanguage } from "./other-language.tsx";

const ProductVariants = lazy(async () => ({
  default: (await loadPart(() => import("../shop/products/product-variants.tsx"))).ProductVariants,
}));

/** What an entry says in one language, by the names of its fields. */
export const valuesIn = (fields: Collection["fields"], all: Values, language: string): Values =>
  Object.fromEntries(
    Object.keys(fields).map((name) => [name, all[keyFor(fields, name, language)] ?? null]),
  );

interface EntryFieldsProps {
  collection: Collection;
  id: string;
  draft: Draft;
  /** Of all languages, with what somebody wrote since. */
  all: Values;
  language: string;
  /** Another language to have in view. */
  compared: string | undefined;
  addresses: Opened["addresses"];
  titles: Titles;
}

export function EntryFields({
  collection: { name: collection, fields, showIf },
  id,
  draft,
  all,
  language,
  compared,
  addresses,
  titles,
}: EntryFieldsProps) {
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
      .map(({ field, slug }) => [field, values[field] ?? slug]),
  );
  return (
    <div className="grid grid-cols-1 gap-6">
      {shown.map(([name, field]) => {
        // Another language is another text, so nothing of a field may stay. What all languages share
        // stays as it is, with a file that is on its way.
        const key = keyFor(fields, name, language);
        const input =
          collection === productsCollection && name === "variants" && field.kind === "list" ? (
            <Suspense>
              <ProductVariants
                product={id}
                pictures={values.images}
                {...{ name, field }}
                path={name}
                value={values[name]}
                onChange={(change) => draft.change(key, change)}
              />
            </Suspense>
          ) : (
            <FieldList
              fields={{ [name]: field }}
              values={{ ...values, ...current }}
              onChange={(_name, change) => draft.change(key, change)}
            />
          );
        return compared && compared !== language && !key.startsWith(`${shared}/`) ? (
          <OtherLanguage
            key={key}
            language={compared}
            field={field}
            value={valuesIn(fields, all, compared)[name]}
            titles={titles}
            onCopy={(value) => draft.change(key, value)}
          >
            {input}
          </OtherLanguage>
        ) : (
          <div key={key}>{input}</div>
        );
      })}
    </div>
  );
}
