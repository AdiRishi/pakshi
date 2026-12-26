import { useFormat, type Action, type Selected } from "@repo/ui";
import { KeyRound, Mail, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";

import { useWords } from "../i18n/words.ts";
import { choiceIn, useSend, type Choice, type ListNow } from "../many/use-send.ts";
import { useSite } from "../shell/site.ts";
import { AccessDialog, useParts } from "./access-dialog.tsx";
import { words } from "./words.ts";

interface ManyPeople {
  readonly bulkActions: (selected: Selected) => readonly Action[];
  /** The form of what somebody has pressed. */
  readonly dialog: ReactNode;
}

/** What staff can do to many people at once. */
export function useManyPeople(options: ListNow): ManyPeople {
  const text = useWords(words);
  const { number } = useFormat();
  const send = useSend(options);
  const parts = useParts();
  const hasMemberships = useSite().accounts?.hasMemberships === true;
  const [open, setOpen] = useState<{ does: "give" | "end"; choice: Choice }>();
  const close = () => setOpen(undefined);
  return {
    bulkActions: choiceIn(options, (choice) => {
      const count = number(choice.count);
      return [
        ...(parts.length
          ? [
              {
                label: text.give,
                icon: <KeyRound aria-hidden />,
                onAction: () => setOpen({ does: "give", choice }),
              },
              { label: text.endMany, onAction: () => setOpen({ does: "end", choice }) },
            ]
          : []),
        {
          label: text.invite,
          icon: <Mail aria-hidden />,
          onAction: () => send({ call: "accounts.invite", input: {}, label: text.invite }, choice),
          asks: {
            kind: "send",
            question: text.inviteManyTitle(count),
            consequence: text.inviteManyWhy,
            confirm: text.inviteConfirm,
          },
        },
        {
          label: text.delete,
          icon: <Trash2 aria-hidden />,
          onAction: () =>
            send(
              { call: "accounts.delete", input: {}, label: text.delete, isForGood: true },
              choice,
            ),
          asks: {
            kind: "delete",
            question: text.deleteManyTitle(count),
            consequence: hasMemberships
              ? `${text.deleteManyWhy} ${text.membershipsEnd}`
              : text.deleteManyWhy,
            confirm: text.deleteConfirm(count),
          },
        },
      ];
    }),
    dialog: open && (
      <AccessDialog
        parts={parts}
        does={open.does}
        title={(open.does === "give" ? text.giveTitle : text.endManyTitle)(
          number(open.choice.count),
        )}
        why={(scope) => {
          if (open.does === "give") return text.giveManyWhy;
          return scope === "all" ? text.endAllManyWhy : text.endManyWhy;
        }}
        send={async (opens, until) => {
          const { choice, does } = open;
          if (does === "give") {
            const input = { opens, until };
            await send({ call: "access.give", input, label: text.giveConfirm }, choice);
          } else await send({ call: "access.end", input: { opens }, label: text.end }, choice);
        }}
        onClose={close}
      />
    ),
  };
}
