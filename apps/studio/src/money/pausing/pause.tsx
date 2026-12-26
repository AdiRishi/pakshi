import { dayOf } from "@repo/definition/values";
import { DateField, FormDialog, toast, useForm } from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";

import { api } from "../../api.ts";
import { useNow } from "../../format/now.ts";
import { useWords } from "../../i18n/words.ts";
import { atFields } from "../../saving/refused.ts";
import { useClock } from "../../shell/site.ts";
import { refreshShopAndMoney, type Membership } from "../data.ts";
import { useBuyerName } from "../names.ts";
import { words } from "./words.ts";

const day = 86_400_000;

interface PauseProps {
  membership: Membership;
  onClose: () => void;
}

/** Staff choose the day on which a membership goes on. */
export function Pause({ membership: { id, title, buyer }, onClose }: PauseProps) {
  const text = useWords(words);
  const client = useQueryClient();
  const { timeZone } = useClock();
  const now = useNow();
  const name = useBuyerName()(buyer);
  const form = useForm<{ until: string | null }>({
    saved: { until: null },
    required: ["until"],
    save: ({ until }) =>
      atFields(async () => {
        if (until === null) return;
        await api.call("money.pause", { membership: id, until });
        toast.success(text.done);
        onClose();
        await refreshShopAndMoney(client);
      }),
  });
  return (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={text.title(title)}
      submit={text.pauseConfirm}
      needsPerson={{ kind: "stop", consequence: text.consequence(name) }}
    >
      <DateField
        label={text.until}
        hint={text.untilHint}
        min={dayOf(now + day, timeZone)}
        max={dayOf(now + 365 * day, timeZone)}
        {...form.field("until")}
      />
    </FormDialog>
  );
}
