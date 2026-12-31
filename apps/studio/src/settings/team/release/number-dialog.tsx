import { FormDialog, NumberField, useForm } from "@repo/ui";
import { useNavigate } from "@tanstack/react-router";

import { useWords } from "../../../i18n/words.ts";
import { words } from "./words.ts";

/** Asks which prepared release to review. The one who deploys it knows its number. */
export function ReleaseDialog({ onClose }: { onClose: () => void }) {
  const text = useWords(words);
  const navigate = useNavigate();
  const form = useForm<{ release: number | null }>({
    saved: { release: null },
    required: ["release"],
    save: async ({ release }) => {
      onClose();
      await navigate({
        to: "/settings/team/releases/$release",
        params: { release: String(release) },
      });
    },
  });
  return (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={text.which}
      description={text.whichWhy}
      submit={text.show}
    >
      <NumberField label={text.number} hint={text.numberHint} min={1} {...form.field("release")} />
    </FormDialog>
  );
}
