import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { api } from "../api.ts";
import { FormDialog } from "../components/dialog.tsx";
import { toasts } from "../components/toasts.tsx";
import { useExplain } from "../errors.ts";
import { wayOf } from "../lists/way.ts";
import { refreshLists } from "./data.ts";

interface DeleteEntryProps {
  entry: { collection: string; id: string; revision: string };
  title: string;
  onClose: () => void;
}

export function DeleteEntry({ entry, title, onClose }: DeleteEntryProps) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const navigate = useNavigate();
  const explain = useExplain();
  const remove = useMutation({
    mutationFn: () => api.call("content.delete", entry),
    onSuccess: async () => {
      toasts.add({ title: t("common.deleted") });
      await navigate({
        to: "/content/$collection",
        params: { collection: entry.collection },
        search: wayOf(entry.collection)?.address ?? {},
        ignoreBlocker: true,
      });
      await refreshLists(client);
    },
  });
  return (
    <FormDialog
      title={t("common.deleteTitle", { title })}
      description={t("content.deleteHelp")}
      action={t("common.delete")}
      danger
      pending={remove.isPending}
      problem={remove.error ? explain(remove.error) : undefined}
      onClose={onClose}
      onSubmit={() => remove.mutate()}
    />
  );
}
