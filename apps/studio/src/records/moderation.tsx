import { Mark, Notice, Section, toast, type Action, type Tone } from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";
import { Check, Undo2 } from "lucide-react";
import { useState, type ReactNode } from "react";

import { api, type Answer } from "../api.ts";
import { Inside } from "../content/change-of.tsx";
import { SendBackDialog } from "../content/send-back.tsx";
import { useWords } from "../i18n/words.ts";
import type { Collection } from "../shell/site.ts";
import { refreshRecords, type SavedRecord } from "./data.ts";
import { words } from "./words.ts";

/** Whether everybody reads a record, in a collection whose records staff approve. */
export function RecordMark({ moderation }: Pick<SavedRecord, "moderation">) {
  const text = useWords(words);
  if (!moderation) return null;
  const { state, isOnline } = moderation;
  const [tone, said]: [Tone, string] =
    state === "approved"
      ? ["good", text.isApproved]
      : state === "sent_back"
        ? ["neutral", isOnline ? text.changeSentBack : text.isSentBack]
        : ["waiting", isOnline ? text.changeWaits : text.isWaiting];
  return <Mark tone={tone}>{said}</Mark>;
}

interface Moderating {
  readonly actions: readonly Action[];
  readonly dialog: ReactNode;
}

/** What somebody does who may approve a record. `isEdited` says that they have to save first. */
export function useModerating(
  { name: collection, can }: Collection,
  { id, moderation, deletedAt }: SavedRecord,
  { title, isEdited }: { readonly title: string; readonly isEdited: boolean },
): Moderating {
  const text = useWords(words);
  const client = useQueryClient();
  const [isSendingBack, setIsSendingBack] = useState(false);
  if (!can.publish || deletedAt !== null || !moderation || moderation.state === "approved")
    return { actions: [], dialog: null };
  const { version } = moderation;
  const seen = { collection, id, ...(version !== null && { version }) };
  return {
    actions: [
      {
        label: text.approve,
        icon: <Check aria-hidden />,
        isDisabled: isEdited,
        onAction: async () => {
          await api.call("records.approve", seen);
          await refreshRecords(client);
          toast.success(text.isApprovedNow);
        },
        asks: {
          kind: "publish",
          question: text.approveTitle(title),
          consequence: text.approveWhy,
          confirm: text.approve,
        },
      },
      ...(moderation.state === "waiting"
        ? [
            {
              label: text.sendBack,
              icon: <Undo2 aria-hidden />,
              isDisabled: isEdited,
              onAction: () => setIsSendingBack(true),
            },
          ]
        : []),
    ],
    dialog: isSendingBack && (
      <SendBackDialog
        title={text.sendBackTitle(title)}
        consequence={text.sendBackWhy}
        onSend={async (note) => {
          await api.call("records.send_back", { ...seen, note });
          await refreshRecords(client);
          toast.success(text.isSentBackNow);
        }}
        onClose={() => setIsSendingBack(false)}
      />
    ),
  };
}

/** Why somebody sent it back, and what approving it would change for everybody. */
export function Compared({
  collection: { fields },
  opened: { record, approved, titles },
}: {
  collection: Collection;
  opened: Answer<"records.open">;
}) {
  const text = useWords(words);
  const note = record.moderation?.note ?? null;
  const shown = Object.fromEntries(
    Object.entries(fields).filter(([, field]) => field.kind !== "privateLink"),
  );
  return (
    <>
      {note !== null && (
        <Notice tone="waiting" title={text.wasSentBack}>
          <span className="whitespace-pre-line">{note}</span>
        </Notice>
      )}
      {approved && (
        <Section title={text.whatChanges}>
          <Inside
            fields={shown}
            before={approved}
            now={record.values}
            titles={titles}
            beforeName={text.isApproved}
          />
        </Section>
      )}
    </>
  );
}
