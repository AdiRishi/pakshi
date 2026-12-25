import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../api.ts";
import { Choices } from "../components/choices.tsx";
import { FormDialog } from "../components/dialog.tsx";
import { toasts } from "../components/toasts.tsx";
import { useExplain } from "../errors.ts";
import { nameDay } from "../format/dates.ts";
import { useClock } from "../shell/site.ts";
import type { Membership } from "./data.ts";
import { useNames } from "./words.ts";

interface StopMembershipProps {
  membership: Membership;
  onClose: () => void;
}

/** Ends a membership now, or when what is paid is over. */
export function StopMembership({ membership, onClose }: StopMembershipProps) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const explain = useExplain();
  const clock = useClock();
  const { id, title, state, record, madeRecord } = membership;
  const { titleOf, labelOf } = useNames(record ? [record] : [], null);
  // The others end by themselves, or nothing is paid any more.
  const canWait = state === "active" || state === "waiting";
  const [when, setWhen] = useState<"end" | "now">(canWait ? "end" : "now");
  const stop = useMutation({
    mutationFn: () => api.call("money.stop", { membership: id, now: when === "now" }),
    onSuccess: async () => {
      await client.invalidateQueries();
      toasts.add({
        title:
          when === "now"
            ? t("memberships.ended")
            : t("memberships.stopped", { when: nameDay(membership.at, clock) }),
      });
      onClose();
    },
  });
  const atEnd = {
    value: "end",
    label: t("memberships.atEnd"),
    help: t("memberships.atEndHelp", { when: nameDay(membership.at, clock) }),
  } as const;
  const now = {
    value: "now",
    label: t("memberships.now"),
    help:
      record && madeRecord
        ? t("memberships.nowHelpRecord", {
            title: titleOf(record),
            label: labelOf(record.collection),
          })
        : t("memberships.nowHelp"),
  } as const;
  return (
    <FormDialog
      title={t("memberships.stopTitle", { title })}
      description={t("memberships.stopHelp")}
      action={t("memberships.stop")}
      danger
      pending={stop.isPending}
      problem={stop.error ? explain(stop.error) : undefined}
      onClose={onClose}
      onSubmit={() => stop.mutate()}
    >
      <Choices
        label={t("memberships.whenLabel")}
        value={when}
        onChange={setWhen}
        options={canWait ? [atEnd, now] : [now]}
      />
    </FormDialog>
  );
}
