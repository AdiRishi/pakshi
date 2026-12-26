import { Dialog, Loaded } from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { api, ask, type Answer } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { RepeatDialog } from "../records/repeat-dialog.tsx";
import { datesIn } from "../records/repeat.ts";
import { words } from "../records/words.ts";
import type { Collection } from "../shell/site.ts";
import { refreshLists } from "./data.ts";

interface RepeatEntryProps {
  entry: { readonly id: string };
  collection: Collection;
  title: string;
  onClose: () => void;
}

/** Copies an entry of the website to other weeks, all of them or none. */
export function RepeatEntry(props: RepeatEntryProps) {
  const { entry, collection, title, onClose } = props;
  const text = useWords(words);
  const query = useQuery({
    ...ask("content.before_repeat", { collection: collection.name, id: entry.id }),
    // Somebody can have published something since the dialog was open the last time.
    gcTime: 0,
  });
  if (query.isPending) return null;
  const [first] = query.data ? datesIn(collection.fields, query.data.dates) : [];
  if (query.data && first !== undefined)
    return <Weeks {...props} first={first} before={query.data} />;
  return (
    <Dialog
      isOpen
      title={text.repeatTitle(title)}
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
    >
      <Loaded from={query}>{() => <p>{text.repeatNoDate}</p>}</Loaded>
    </Dialog>
  );
}

interface WeeksProps extends RepeatEntryProps {
  first: string;
  before: Answer<"content.before_repeat">;
}

function Weeks({ entry, collection, title, first, before, onClose }: WeeksProps) {
  const text = useWords(words);
  const client = useQueryClient();
  const { revision, online, most, leavesOut, dates } = before;
  return (
    <RepeatDialog
      title={title}
      first={first}
      fields={collection.fields}
      values={dates}
      most={most}
      note={leavesOut ? text.repeatOnlyOnline : undefined}
      needsPerson={
        online.length ? { kind: "publish", consequence: text.repeatOnlineWhy } : undefined
      }
      add={async (copies, { start, moving }) => {
        const original = { collection: collection.name, id: entry.id, revision };
        await api.call("content.repeat", { ...original, start, moving, copies });
        return [];
      }}
      onClose={() => {
        onClose();
        refreshLists(client).catch(reportError);
      }}
    />
  );
}
