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

import { api, type Answer, type Question } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { rolesQuery, useRefreshTeam, type Team } from "./data.ts";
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
  /** An invitation that ran out or got lost. */
  again?: Question<"staff.invite"> | undefined;
  /** Shows the link, on a site that sends no emails. */
  onLink: (link: NewLink) => void;
  onClose: () => void;
}

export function InviteDialog({ again, onLink, onClose }: InviteDialogProps) {
  const text = useWords(words);
  const refresh = useRefreshTeam();
  const form = useForm<{ email: string; role: string | null }>({
    saved: { email: again?.email ?? "", role: again?.role ?? null },
    required: ["email", "role"],
    save: async ({ email, role }) => {
      try {
        const link = await api.call("staff.invite", { email, role: role ?? "" });
        await refresh();
        onClose();
        if (link.emailed) toast.success(text.sent(email));
        else onLink({ link, title: text.linkFor(email), why: text.linkWhy });
        return undefined;
      } catch (error) {
        if (!(error instanceof StaffRefusal && error.fields.includes("email"))) throw error;
        return { mistakes: { email: error.message } };
      }
    },
  });
  return (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={text.invite}
      submit={text.send}
      needsPerson={{ kind: "send", consequence: text.inviteWhy }}
    >
      <TextField label={text.theirEmail} type="email" {...form.field("email")} />
      <RoleField {...form.field("role")} />
    </FormDialog>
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
