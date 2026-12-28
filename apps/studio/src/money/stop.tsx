import { FormDialog, RadioField, toast, useForm } from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";

import { api } from "../api.ts";
import { nameDay } from "../format/dates.ts";
import { useWords } from "../i18n/words.ts";
import { useClock } from "../shell/site.ts";
import { refreshShopAndMoney, type Membership } from "./data.ts";
import { words as ofMemberships } from "./membership-words.ts";
import { useNames } from "./names.ts";
import { words } from "./words.ts";

interface StopMembershipProps {
  membership: Membership;
  onClose: () => void;
}

/** Ends a membership now, or when what is paid is over. */
export function StopMembership({ membership, onClose }: StopMembershipProps) {
  const text = useWords(words);
  const client = useQueryClient();
  const own = useWords(ofMemberships);
  const { id, title, state, record, madeRecord, paidUntil, renewal, provider } = membership;
  const { titleOf, labelOf } = useNames(record ? [record] : [], null);
  const lastDay = nameDay(paidUntil, useClock());
  // The others end by themselves, or nothing is paid any more.
  const canWait = ["active", "waiting", "held", "on_a_break"].includes(state);
  const asksProvider = provider !== null && (renewal === "provider" || renewal === "enrolling");
  const form = useForm<{ when: "end" | "now" | null }>({
    saved: { when: canWait ? "end" : "now" },
    required: ["when"],
    save: async ({ when }) => {
      await api.call("money.stop", { membership: id, now: when === "now" });
      const later = asksProvider ? own.asked(provider, lastDay) : text.stopped(lastDay);
      toast.success(when === "now" ? text.ended : later);
      onClose();
      await refreshShopAndMoney(client);
    },
  });
  const now = {
    value: "now",
    label: text.now,
    hint:
      record && madeRecord
        ? text.nowHintRecord(titleOf(record), labelOf(record.collection))
        : text.nowHint,
  } as const;
  return (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={text.stopTitle(title)}
      submit={text.stopConfirm}
      needsPerson={{
        kind: "stop",
        consequence: asksProvider ? own.providerEnds(provider) : text.stopWhy,
      }}
    >
      <RadioField
        label={text.whenEnds}
        choices={
          canWait
            ? [{ value: "end", label: text.atEnd, hint: text.atEndHint(lastDay) }, now]
            : [now]
        }
        {...form.field("when")}
      />
    </FormDialog>
  );
}
