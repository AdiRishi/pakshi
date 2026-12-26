import { isTranslated, type Fields } from "@repo/definition";
import { StaffRefusal } from "@repo/staff-client";

import { api, type Answer } from "../api.ts";
import { isBlank, type Values } from "../fields/values.ts";
import { wasSavedBefore } from "../records/repeat.ts";
import { isSetBySite } from "../records/use-record-form.ts";

/** What a copy starts with. Without an address, because it gets one of its own from its title. */
const copyOf = (fields: Fields, values: Values): Values =>
  Object.fromEntries(
    Object.entries(fields).flatMap(([name, field]) =>
      isSetBySite(field) ? [] : [[name, values[name] ?? null] as const],
    ),
  );

interface CopyOptions {
  collection: string;
  fields: Fields;
  opened: Pick<Answer<"content.open">, "languages">;
  /** The ID of the copy. With the same one, a second try goes on with what the first one saved. */
  id: string;
  /** Changes what is different in the copy, such as its day. */
  change?: (values: Values) => Values;
}

/** Saves the draft of an entry as another one, in every language that somebody has written in. */
export async function saveCopy({
  collection,
  fields,
  opened,
  id,
  change = (values) => values,
}: CopyOptions) {
  const copy = { collection, id };
  const [first, ...others] = opened.languages;
  if (!first) throw new Error("A site has at least one language.");
  let revision: string;
  try {
    const values = change(copyOf(fields, first.values));
    const draft = { ...copy, language: first.language, values, seo: null, revision: null };
    ({ revision } = await api.call("content.save_draft", draft));
  } catch (error) {
    if (!(error instanceof StaffRefusal && wasSavedBefore(error))) throw error;
    const { state } = await api.call("content.open", copy);
    if (!state) throw error;
    ({ revision } = state);
  }
  const translated = Object.fromEntries(
    Object.entries(fields).filter(([, field]) => isTranslated(field)),
  );
  for (const { language, values } of others) {
    const isWritten = Object.entries(translated).some(
      ([name, { kind }]) => kind !== "slug" && !isBlank(values[name]),
    );
    if (!isWritten) continue;
    const draft = { ...copy, language, values: copyOf(translated, values), seo: null, revision };
    ({ revision } = await api.call("content.save_draft", draft));
  }
  return revision;
}
