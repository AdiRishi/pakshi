import { differsByLanguage, type Fields, isOptional, startOf } from "@repo/definition";
import { StaffRefusal } from "@repo/staff-client";

import { api } from "../api.ts";
import { isBlank } from "../fields/values.ts";
import { wasSavedBefore } from "../records/repeat.ts";
import { editable } from "../records/use-record-form.ts";
import type { Collection } from "../shell/site.ts";
import { additionsTo } from "../shop/products/additions.tsx";
import { changedKeys } from "./differences.tsx";
import { flatten, seoKey, startOfDraft, type Opened } from "./draft.ts";

/** A lost answer can explain exactly one more saved language, with the others still untouched. */
function matchesCopy(fields: Fields, sent: Opened["languages"], saved: Opened) {
  const languages = saved.languages.map(({ language }) => language);
  const expected = {
    // An untouched translation reads back without optional editor defaults.
    ...startOfDraft(fields, languages, (field) => (isOptional(field) ? null : startOf(field))),
    ...flatten(fields, { languages: sent }),
    ...Object.fromEntries(languages.map((language) => [seoKey(language), null])),
  };
  return changedKeys(fields, flatten(fields, saved), expected).length === 0;
}

/** Keeps the original words and the last confirmed revision together until this copy is finished. */
export async function prepareCopy({ name: collection, fields }: Collection, original: string) {
  const copy = { collection, id: crypto.randomUUID() };
  const { copyEntry } = additionsTo(collection);
  const { languages } = await api.call("content.open", { collection, id: original });
  const all = editable(fields);
  const translated = Object.entries(all).flatMap(([name, field]) =>
    differsByLanguage(field) ? [name] : [],
  );
  const written = languages.filter(
    ({ values }, index) => index === 0 || translated.some((name) => !isBlank(values[name])),
  );
  let revision: string | null = null;
  let next = 0;

  async function findCopy() {
    try {
      return await api.call("content.open", copy);
    } catch (error) {
      if (revision === null && error instanceof StaffRefusal && error.code === "not_found")
        return undefined;
      throw error;
    }
  }

  async function save(retry: boolean) {
    const saved = retry ? await findCopy() : undefined;
    if (saved && saved.state?.revision !== revision) {
      if (copyEntry) return "found";
      const { state } = saved;
      if (
        !state ||
        state.published.length ||
        state.scheduled ||
        state.review ||
        !matchesCopy(all, written.slice(0, next + 1), saved)
      )
        return "changed";
      revision = state.revision;
      next++;
    }
    try {
      if (copyEntry) await copyEntry(original, copy.id);
      else {
        for (const { language, values } of written.slice(next)) {
          const names = next === 0 ? Object.keys(all) : translated;
          const draft = Object.fromEntries(names.map((name) => [name, values[name] ?? null]));
          ({ revision } = await api.call("content.save_draft", {
            ...copy,
            language,
            values: draft,
            seo: null,
            revision,
          }));
          next++;
        }
      }
    } catch (error) {
      if (error instanceof StaffRefusal && (error.code === "condition" || wasSavedBefore(error)))
        return "changed";
      throw error;
    }
    return "saved";
  }
  return { copy, save };
}
