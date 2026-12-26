import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../api.ts";
import { FormDialog } from "../components/dialog.tsx";
import { TextField } from "../components/field.tsx";
import { toasts } from "../components/toasts.tsx";
import { useExplain } from "../errors.ts";
import { nameOfPerson, refreshPeople, type Person } from "./data.ts";

interface ChangeAddressProps {
  person: Person;
  onClose: () => void;
}

/** For somebody who has signed in, and can't read the old mailbox any more. */
export function ChangeAddress({ person, onClose }: ChangeAddressProps) {
  const { id, version, email: old } = person;
  const { t } = useTranslation();
  const client = useQueryClient();
  const explain = useExplain();
  const [email, setEmail] = useState("");
  const change = useMutation({
    mutationFn: () => api.call("accounts.change_address", { id, version, email }),
    onSuccess: async () => {
      await refreshPeople(client);
      toasts.add({ title: t("people.addressChanged") });
      onClose();
    },
  });
  return (
    <FormDialog
      title={t("people.addressTitle", { name: nameOfPerson(person) })}
      description={t("people.addressHelp", { email: old })}
      action={t("people.address")}
      pending={change.isPending}
      problem={change.error ? explain(change.error) : undefined}
      onClose={onClose}
      onSubmit={() => {
        if (email.trim()) change.mutate();
      }}
    >
      <TextField
        label={t("people.newAddress")}
        type="email"
        autoComplete="off"
        required
        value={email}
        onChange={({ target }) => setEmail(target.value)}
      />
    </FormDialog>
  );
}
