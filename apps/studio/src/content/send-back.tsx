import { FormDialog, LongTextField, useForm } from "@repo/ui";

import { useWords } from "../i18n/words.ts";
import { words } from "./editor-words.ts";

interface SendBackDialogProps {
  /** Who asked for the review. */
  name: string;
  onSend: (note: string) => Promise<void>;
  onClose: () => void;
}

/** Says what should change before an entry goes online. */
export function SendBackDialog({ name, onSend, onClose }: SendBackDialogProps) {
  const text = useWords(words);
  const form = useForm({
    saved: { note: "" },
    required: ["note"],
    save: async ({ note }) => {
      await onSend(note);
      onClose();
    },
  });
  return (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={text.sendBackTitle(name)}
      submit={text.sendBackConfirm}
      needsPerson={{ kind: "send", consequence: text.sendBackWhy(name) }}
    >
      <LongTextField label={text.note} maxLength={1000} {...form.field("note")} />
    </FormDialog>
  );
}
