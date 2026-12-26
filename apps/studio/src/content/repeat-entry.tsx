import { useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { RepeatDialog } from "../records/repeat-dialog.tsx";
import { datesIn } from "../records/repeat.ts";
import { words } from "../records/words.ts";
import type { Collection } from "../shell/site.ts";
import { saveCopy } from "./copy.ts";
import { entryQuery, refreshLists } from "./data.ts";

interface RepeatEntryProps {
  entry: { readonly id: string };
  collection: Collection;
  title: string;
  onClose: () => void;
}

/**
 * Copies an entry to other weeks, as its draft is now. The copies are online if the entry is and this
 * person may publish. Otherwise they are drafts.
 */
export function RepeatEntry({ entry, collection, title, onClose }: RepeatEntryProps) {
  const { repeatOnlineWhy } = useWords(words);
  const client = useQueryClient();
  const { name, fields, can } = collection;
  const { data: opened, isFetching } = useQuery({ ...entryQuery(name, entry.id), staleTime: 0 });
  const values = opened?.languages[0]?.values;
  const start = values && datesIn(fields, values)[0];
  if (!opened || isFetching || !values || start === undefined) return null;
  const published = opened.state?.published.map(({ language }) => language) ?? [];
  const online = can.publish ? published : [];
  return (
    <RepeatDialog
      title={title}
      first={start}
      fields={fields}
      values={values}
      needsPerson={online.length ? { kind: "publish", consequence: repeatOnlineWhy } : undefined}
      add={async (change, id) => {
        const revision = await saveCopy({ collection: name, fields, opened, id, change });
        if (online.length)
          await api.call("content.publish", { collection: name, id, languages: online, revision });
      }}
      onClose={() => {
        onClose();
        refreshLists(client).catch(reportError);
      }}
    />
  );
}
