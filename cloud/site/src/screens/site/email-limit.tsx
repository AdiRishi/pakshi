import { mostEmailsADay } from "@repo/cloud-contract/limits";
import { FormDialog, NumberField, useForm, useFormat } from "@repo/ui";
import { useAction } from "pakshi/react";

import { limitEmails } from "../../pages/settings";
import { useWords } from "../../words";
import { orRefuseForm } from "../use-do";
import { words } from "./settings-words";

/** How many emails one site may send. Left empty, it has the number for all sites. */
export function EmailLimit({
  name,
  own,
  forAll,
  title,
  isOpen,
  onOpenChange,
}: {
  readonly name: string;
  readonly own: number | null;
  readonly forAll: number;
  readonly title: string;
  readonly isOpen: boolean;
  readonly onOpenChange: (isOpen: boolean) => void;
}) {
  const text = useWords(words);
  const { number } = useFormat();
  const { run } = useAction(limitEmails);
  const form = useForm<{ emailsADay: number | null }>({
    saved: { emailsADay: own },
    save: async ({ emailsADay }) => orRefuseForm(run)({ name, emailsADay }),
  });
  return (
    <FormDialog
      form={form}
      title={title}
      submit={text.changeEmails}
      done={text.emailsSaved}
      isOpen={isOpen}
      onOpenChange={onOpenChange}
    >
      <NumberField
        label={text.notices}
        hint={text.noticesHint(number(forAll))}
        min={1}
        max={mostEmailsADay}
        {...form.field("emailsADay")}
      />
    </FormDialog>
  );
}
