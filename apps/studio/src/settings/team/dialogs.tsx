import { StaffRefusal } from "@repo/staff-client";
import {
  CopyText,
  Dialog,
  FormDialog,
  Loaded,
  RadioField,
  TextField,
  toast,
  useForm,
  useFormat,
  type FormField,
} from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { api, type Answer } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { SecondStep } from "../../money/second-step.tsx";
import { useHasSecondStep } from "../../shell/me.ts";
import { ownerRole, rolesQuery, useRefreshTeam, type Team } from "./data.ts";
import { recoveryWords } from "./recovery-words.ts";
import { words } from "./words.ts";

/** A link that somebody has to pass on, with whom it is for. */
export interface NewLink {
  readonly link: Answer<"staff.make_password_link">;
  readonly title: string;
  readonly why: string;
}

/** One of the roles, by its ID. */
function RoleField(field: FormField<string | null>) {
  const text = useWords(words);
  const query = useQuery(rolesQuery);
  return (
    <Loaded from={query}>
      {({ roles }) => (
        <RadioField
          label={text.whatCanTheyDo}
          choices={roles.map(({ id, label, help }) => ({
            value: id,
            label,
            ...(help !== null && { hint: help }),
          }))}
          {...field}
        />
      )}
    </Loaded>
  );
}

interface InviteDialogProps {
  email: string;
  role: string | null;
  /** Shows the link, on a site that sends no emails. */
  onLink: (link: NewLink) => void;
  onClose: () => void;
}

export function useInvitationDelivery({
  onClose,
  onLink,
}: Pick<InviteDialogProps, "onClose" | "onLink">) {
  const text = useWords(words);
  const refresh = useRefreshTeam();
  return async (email: string, link: Answer<"staff.invite">) => {
    await refresh();
    onClose();
    if (link.emailed) toast.success(text.sent(email));
    else onLink({ link, title: text.linkFor(email), why: text.linkWhy });
  };
}

export function InviteDialog({ email, role, onLink, onClose }: InviteDialogProps) {
  const text = useWords(words);
  const { powers } = useWords(recoveryWords);
  const hasSecondStep = useHasSecondStep();
  const [isConnecting, setIsConnecting] = useState(false);
  const deliver = useInvitationDelivery({ onClose, onLink });
  const form = useForm({
    saved: { email, role },
    required: ["email", "role"],
    save: async ({ email, role }) => {
      if (role === ownerRole && !hasSecondStep) {
        setIsConnecting(true);
        return;
      }
      try {
        const link = await api.call("staff.invite", { email, role: role ?? "" });
        await deliver(email, link);
        return undefined;
      } catch (error) {
        if (!(error instanceof StaffRefusal && error.fields.includes("email"))) throw error;
        return { mistakes: { email: error.message } };
      }
    },
  });
  const dialog = (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={text.invite}
      submit={text.send}
      needsPerson={{
        kind: "send",
        consequence: form.values.role === ownerRole ? powers : text.inviteWhy,
      }}
    >
      <TextField label={text.theirEmail} type="email" {...form.field("email")} />
      <RoleField {...form.field("role")} />
    </FormDialog>
  );
  return role === ownerRole || isConnecting ? (
    <SecondStep onClose={isConnecting ? () => setIsConnecting(false) : onClose}>
      {dialog}
    </SecondStep>
  ) : (
    dialog
  );
}

export function RoleDialog({
  member: { id, name, role },
  onClose,
}: {
  member: Team["members"][number];
  onClose: () => void;
}) {
  const text = useWords(words);
  const refresh = useRefreshTeam();
  const form = useForm<{ role: string | null }>({
    saved: { role: role.id },
    required: ["role"],
    save: async (values) => {
      await api.call("staff.change_role", { id, role: values.role ?? "" });
      await refresh();
    },
  });
  return (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={text.roleOf(name)}
      submit={text.change}
      done={text.changed(name)}
      needsPerson={{ kind: "allow", consequence: text.countsAtOnce }}
    >
      <RoleField {...form.field("role")} />
    </FormDialog>
  );
}

/** A link for the owner to pass on. Pakshi never shows it again. */
export function LinkDialog({
  link: { url, expiresAt },
  title,
  why,
  onClose,
}: NewLink & { onClose: () => void }) {
  const text = useWords(words);
  const { momentInside } = useFormat();
  return (
    <Dialog isOpen onOpenChange={onClose} title={title} description={why}>
      <CopyText text={url} label={text.copyLink} />
      <p className="text-muted-foreground">{text.linkUntil(momentInside(expiresAt))}</p>
    </Dialog>
  );
}
