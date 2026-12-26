import { isTranslated, type Fields } from "@repo/definition";
import { StaffRefusal } from "@repo/staff-client";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { api, type Answer } from "../api.ts";
import { isBlank, type Values } from "../fields/values.ts";
import { useWords } from "../i18n/words.ts";
import { RepeatDialog } from "../records/repeat-dialog.tsx";
import { datesIn, wasSavedBefore } from "../records/repeat.ts";
import { isSetBySite } from "../records/use-record-form.ts";
import { words } from "../records/words.ts";
import type { Collection } from "../shell/site.ts";
import { entryQuery, refreshLists } from "./data.ts";

interface RepeatEntryProps {
  entry: { readonly id: string };
  collection: Collection;
  title: string;
  onClose: () => void;
}

/** Copies an entry of the website to other weeks, as its draft is now. */
export function RepeatEntry({ entry, ...props }: RepeatEntryProps) {
  const query = useQuery({ ...entryQuery(props.collection.name, entry.id), staleTime: 0 });
  return query.data && !query.isFetching && <Weeks {...props} opened={query.data} />;
}

/** What a copy starts with. Without an address, because it gets one of its own from its title. */
const copyOf = (fields: Fields, values: Values): Values =>
  Object.fromEntries(
    Object.entries(fields).flatMap(([name, field]) =>
      isSetBySite(field) ? [] : [[name, values[name] ?? null] as const],
    ),
  );

interface WeeksProps extends Omit<RepeatEntryProps, "entry"> {
  opened: Answer<"content.open">;
}

/** The copies are online if the entry is and this person may publish. Otherwise they are drafts. */
function Weeks({ collection, title, opened, onClose }: WeeksProps) {
  const { repeatOnlineWhy } = useWords(words);
  const client = useQueryClient();
  const { name, fields, can } = collection;
  const published = opened.state?.published.map(({ language }) => language) ?? [];
  const online = can.publish ? published : [];
  const [first, ...others] = opened.languages;
  const start = first && datesIn(fields, first.values)[0];
  if (!first || start === undefined) return null;
  const { language: main, values: texts } = first;

  /** The texts of a language that somebody has written in. */
  const translated = others.flatMap(({ language, values }) => {
    const own = Object.fromEntries(
      Object.entries(fields).filter(([, field]) => isTranslated(field)),
    );
    return Object.keys(own).some((one) => own[one]?.kind !== "slug" && !isBlank(values[one]))
      ? [{ language, values, own }]
      : [];
  });

  async function add(move: (values: Values) => Values, copy: string) {
    const target = { collection: name, id: copy };
    let revision: string;
    try {
      const values = move(copyOf(fields, texts));
      const draft = { ...target, language: main, values, seo: null, revision: null };
      ({ revision } = await api.call("content.save_draft", draft));
    } catch (error) {
      if (!(error instanceof StaffRefusal && wasSavedBefore(error))) throw error;
      const { state } = await client.query({ ...entryQuery(name, copy), staleTime: 0 });
      if (!state) throw error;
      ({ revision } = state);
    }
    for (const { language, values: written, own } of translated) {
      const draft = { ...target, language, values: copyOf(own, written), seo: null, revision };
      ({ revision } = await api.call("content.save_draft", draft));
    }
    if (online.length)
      await api.call("content.publish", { ...target, languages: online, revision });
  }

  return (
    <RepeatDialog
      title={title}
      first={start}
      fields={fields}
      values={texts}
      needsPerson={online.length ? { kind: "publish", consequence: repeatOnlineWhy } : undefined}
      add={add}
      onClose={() => {
        onClose();
        refreshLists(client).catch(reportError);
      }}
    />
  );
}
