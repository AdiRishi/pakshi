import { addDays } from "@repo/definition/time";
import { DateField, FormDialog, toast, useForm } from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";

import { api } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { atFields } from "../../saving/refused.ts";
import { useClock } from "../../shell/site.ts";
import { refreshShopAndMoney, type Membership } from "../data.ts";
import { useBuyerName } from "../names.ts";
import { words } from "./words.ts";

interface PauseProps {
  membership: Membership;
  onClose: () => void;
}

/** Staff choose the day on which a membership goes on. */
export function Pause({ membership: { id, title, buyer }, onClose }: PauseProps) {
  const text = useWords(words);
  const client = useQueryClient();
  const { today } = useClock();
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
        min={addDays(today, 1)}
        max={Temporal.PlainDate.from(today).add({ years: 1 }).toString()}
        {...form.field("until")}
      />
    </FormDialog>
  );
}
