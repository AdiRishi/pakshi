import { FormDialog, LongTextField, useForm } from "@repo/ui";

import { useWords } from "../i18n/words.ts";
import { words } from "./editor-words.ts";

interface SendBackDialogProps {
  title: string;
  /** Who reads the note, and what stays as it is. */
  consequence: string;
  onSend: (note: string) => Promise<void>;
  onClose: () => void;
}

/** Says what should change before something goes online. */
export function SendBackDialog({ title, consequence, onSend, onClose }: SendBackDialogProps) {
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
      title={title}
      submit={text.sendBackConfirm}
      needsPerson={{ kind: "send", consequence }}
    >
      <LongTextField label={text.note} maxLength={1000} {...form.field("note")} />
    </FormDialog>
  );
}
