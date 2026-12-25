import { isTranslated } from "@repo/definition";
import { needsValue } from "@repo/fields";

import { showIfOf } from "../conditions/tests.ts";
import type { Collection } from "../schema/layout.ts";

/** The fields of a single that have no value in a language in which nobody has published it. */
export const unknownIn = ({ fields }: Collection, isElsewhere: boolean) =>
  [...fields.values()].filter(({ field }) => !isElsewhere || isTranslated(field));

/** The field that keeps a page from reading a single there, because it has no default either. */
export const missingIn = (collection: Collection, published: readonly string[], language: string) =>
  published.includes(language)
    ? undefined
    : unknownIn(collection, published.length > 0).find(
        ({ name, field }) => needsValue(field) && !showIfOf(collection, name),
      );
