import { toast, useFormat, type Action } from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { CalendarClock, CalendarDays, CalendarSync, CalendarX, Copy, History } from "lucide-react";

import { useHistoryOf } from "../activity/use-history.tsx";
import { api } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { wayOf } from "../lists/way.ts";
import { words as ofRecords } from "../records/words.ts";
import type { Collection } from "../shell/site.ts";
import { additionsTo } from "../shop/products/additions.tsx";
import { saveCopy } from "./copy.ts";
import { refreshLists } from "./data.ts";
import type { Draft, EntryState } from "./draft.ts";
import { words } from "./editor-words.ts";
import type { RunStep } from "./use-publish.ts";

interface MenuOptions {
  collection: Collection;
  id: string;
  title: string;
  draft: Draft;
  /** `null` for an entry that nobody has saved yet, which only has "Publish later". */
  state: EntryState | null;
  /** Whether it is on a day, so that it can be on others too. */
  canRepeat: boolean;
  runStep: RunStep;
  onSchedule: () => Promise<void>;
  /** The language that this person writes in. */
  language: string;
  onOpen: (dialog: "repeat" | "offline" | "date") => void;
}

/** What can happen to an entry as a whole, beside publishing it now. */
export function useEntryMenu({
  collection,
  id,
  title,
  draft,
  state,
  canRepeat,
  runStep,
  onSchedule,
  language,
  onOpen,
}: MenuOptions): readonly (readonly Action[])[] {
  const text = useWords(words);
  const { momentInside } = useFormat();
  const { repeat } = useWords(ofRecords);
  const client = useQueryClient();
  const navigate = useNavigate();
  const { name, fields, made, can } = collection;
  const isBusy = draft.read().clash !== null;
  const published = state?.published.map(({ language }) => language) ?? [];
  const history = useHistoryOf({ kind: "entry", collection: name, id, name: title });
  const isOne = made === "content" && state !== null;

  const later: Action = {
    label: text.later,
    icon: <CalendarClock aria-hidden />,
    isDisabled: isBusy,
    onAction: onSchedule,
  };
  const publishing = can.publish ? [later] : [];
  if (!state) return [publishing];

  async function duplicate() {
    if (!(await draft.save({ isForced: true }))) return;
    const copy = crypto.randomUUID();
    const opened = await api.call("content.open", { collection: name, id });
    const { copyEntry } = additionsTo(name);
    if (copyEntry) await copyEntry(id, copy);
    else await saveCopy({ collection: name, fields, opened, id: copy });
    toast.success(text.isDuplicate);
    await navigate({ to: "/content/$collection/$id", params: { collection: name, id: copy } });
    await refreshLists(client);
  }

  async function remove() {
    // Waits for what is being saved, which would change the revision.
    await draft.save();
    const { revision } = draft.read().state ?? {};
    if (revision === undefined) return;
    await api.call("content.delete", { collection: name, id, revision });
    toast.success(text.deleted(title));
    await navigate({
      to: "/content/$collection",
      params: { collection: name },
      search: wayOf(name)?.address ?? {},
      ignoreBlocker: true,
    });
    await refreshLists(client);
  }

  return [
    [
      ...publishing,
      ...(can.publish
        ? [
            {
              label: text.end,
              icon: <CalendarX aria-hidden />,
              isDisabled: isBusy,
              onAction: () => onOpen("offline"),
            },
          ]
        : []),
      ...(can.publish && published.length
        ? [
            {
              label: text.date,
              icon: <CalendarDays aria-hidden />,
              isDisabled: isBusy,
              onAction: () => onOpen("date"),
            },
          ]
        : []),
      {
        label: text.history,
        icon: <History aria-hidden />,
        link: (
          <Link
            to="/content/$collection/$id/history"
            params={{ collection: name, id }}
            search={{ language }}
          />
        ),
      },
      ...history,
    ],
    [
      ...(isOne && can.create
        ? [{ label: text.duplicate, icon: <Copy aria-hidden />, onAction: duplicate }]
        : []),
      ...(canRepeat
        ? [
            {
              label: repeat,
              icon: <CalendarSync aria-hidden />,
              isDisabled: isBusy,
              onAction: async () => {
                if (await draft.save({ isForced: true })) onOpen("repeat");
              },
            },
          ]
        : []),
    ],
    [
      ...(published.length && can.publish
        ? [
            {
              label: text.takeOffline,
              onAction: async () => {
                await runStep({ kind: "unpublish", languages: published });
                toast.success(text.isOffline);
              },
              asks: {
                kind: "publish",
                question: text.offlineTitle,
                consequence: [
                  text.offlineWhy,
                  state.scheduled && text.offlinePlan(momentInside(state.scheduled.at)),
                ]
                  .filter(Boolean)
                  .join(" "),
                confirm: text.offlineConfirm,
              },
            } as const,
          ]
        : []),
      ...(isOne && can.delete && (can.publish || !published.length)
        ? [
            {
              label: text.delete,
              onAction: remove,
              asks: {
                kind: "delete",
                question: text.deleteTitle(title),
                consequence: text.deleteWhy,
                confirm: text.deleteConfirm,
              },
            } as const,
          ]
        : []),
    ],
  ];
}
