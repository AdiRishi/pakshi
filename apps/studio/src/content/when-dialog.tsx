import { dayOf } from "@repo/definition/values";
import { FormDialog, MomentField, useForm, useFormat } from "@repo/ui";

import { addDays, fromLocalInput, toLocalInput } from "../format/clock.ts";
import { useNow } from "../format/now.ts";
import { useWords } from "../i18n/words.ts";
import { useClock } from "../shell/site.ts";
import type { EntryState } from "./draft.ts";
import { words } from "./editor-words.ts";

interface WhenDialogProps {
  /** When it goes offline by itself, or when it went online. */
  asks: "offline" | "date";
  title: string;
  state: EntryState;
  onChoose: (at: number) => Promise<void>;
  onClose: () => void;
}

/** Asks for one moment of an entry. */
export function WhenDialog({ asks, title, state, onChoose, onClose }: WhenDialogProps) {
  const text = useWords(words);
  const { momentInside } = useFormat();
  const clock = useClock();
  const now = useNow();
  const isEnd = asks === "offline";
  const known = isEnd ? state.offline?.at : (state.publishedAt ?? now);
  const timeOf = (when: string | null) => (when === null ? undefined : fromLocalInput(when, clock));
  const form = useForm<{ when: string | null }>({
    saved: {
      when:
        known === undefined
          ? `${addDays(dayOf(now, clock.timeZone), 7)}T18:00`
          : toLocalInput(known, clock),
    },
    required: ["when"],
    check: ({ when }) => {
      const at = timeOf(when);
      if (at === undefined || at > Date.now() === isEnd) return {};
      return { when: isEnd ? text.whenPast : text.dateToCome };
    },
    save: async ({ when }) => {
      const at = timeOf(when);
      if (at === undefined) return;
      await onChoose(at);
      onClose();
    },
  });
  const at = timeOf(form.values.when);
  return (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={(isEnd ? text.endTitle : text.dateTitle)(title)}
      submit={isEnd ? text.endAt(at === undefined ? "" : momentInside(at)) : text.dateConfirm}
      needsPerson={{ kind: "publish", consequence: isEnd ? text.endWhy : text.dateWhy }}
    >
      <MomentField label={isEnd ? text.when : text.dateLabel} {...form.field("when")} />
    </FormDialog>
  );
}
