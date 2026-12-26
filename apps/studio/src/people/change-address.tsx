import { FormDialog, TextField, useForm } from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";

import { api } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { nameOfPerson, refreshPeople, type Person } from "./data.ts";
import { words } from "./words.ts";

interface ChangeAddressProps {
  person: Person;
  onClose: () => void;
}

/** For somebody who has signed in, and can't read the old mailbox any more. */
export function ChangeAddress({ person, onClose }: ChangeAddressProps) {
  const { id, version, email: old } = person;
  const text = useWords(words);
  const client = useQueryClient();
  const form = useForm({
    saved: { email: "" },
    required: ["email"],
    save: async ({ email }) => {
      await api.call("accounts.change_address", { id, version, email });
      await refreshPeople(client);
    },
  });
  return (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={text.addressTitle(nameOfPerson(person))}
      description={text.addressWhy}
      submit={text.address}
      done={text.addressChanged}
      needsPerson={{ kind: "allow", consequence: text.addressEnds(old ?? "") }}
    >
      <TextField label={text.newAddress} type="email" {...form.field("email")} />
    </FormDialog>
  );
}
