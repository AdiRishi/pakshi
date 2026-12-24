import type { MediaUse, MediaAsset } from "@pakshi/staff";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { api, describeError } from "../api.ts";
import { Button } from "../components/button.tsx";
import { ConfirmDialog } from "../components/confirm-dialog.tsx";
import { Dialog, DialogActions } from "../components/dialog.tsx";
import { toasts } from "../components/toasts.tsx";
import { readLabel } from "../i18n/index.ts";
import { useOpens } from "../shell/entries.ts";
import { forgetImage, refreshImages } from "./data.ts";

interface DeleteDialogProps {
  /** The image as staff saw it when they opened this. */
  asset: MediaAsset;
  onDeleted: () => void;
  onClose: () => void;
}

export function DeleteDialog({ asset, onDeleted, onClose }: DeleteDialogProps) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const { id, name, version } = asset;
  const remove = useMutation({
    mutationFn: () => api.media("delete", { id, version }),
    onSuccess: async ({ status }) => {
      // After a lost reply, the image is already gone.
      if (status !== "deleted" && status !== "missing") return;
      toasts.add({ title: t("images.delete.done") });
      onDeleted();
      forgetImage(client, id);
      await refreshImages(client);
    },
  });

  if (remove.data?.status === "used")
    return (
      <Dialog open modal="alert" onClose={onClose} title={t("images.delete.refused")}>
        <Uses by={remove.data.by} />
        <DialogActions>
          <Button onClick={onClose}>{t("common.close")}</Button>
        </DialogActions>
      </Dialog>
    );

  function problem() {
    if (remove.error) return describeError(t, remove.error);
    return remove.data?.status === "conflict" ? t("images.delete.conflict") : undefined;
  }
  return (
    <ConfirmDialog
      danger
      title={t("images.delete.title", { name })}
      description={t("images.delete.help")}
      action={t("images.delete.confirm")}
      pending={remove.isPending}
      problem={problem()}
      onCancel={onClose}
      onConfirm={() => remove.mutate()}
    />
  );
}

/** The site names no more places than this. */
const mostNamed = 10;

function Uses({ by }: { by: readonly MediaUse[] }) {
  const { t } = useTranslation();
  const opens = useOpens();
  return (
    <>
      <p className="text-muted mt-1.5 text-pretty">{t("images.delete.used")}</p>
      <ul className="mt-3 max-h-[40dvh] overflow-y-auto">
        {by.map(({ label, title, open }) => (
          <li key={open || title} className="border-line border-b py-2 last:border-0">
            {opens(open) ? (
              <a
                href={`#${open}`}
                target="_blank"
                rel="noreferrer"
                className="decoration-control hover:decoration-ink underline underline-offset-4"
              >
                {title || t("content.untitled")}
              </a>
            ) : (
              title || t("content.untitled")
            )}
            <span className="text-muted ml-2">{readLabel(label)}</span>
          </li>
        ))}
      </ul>
      {by.length >= mostNamed && <p className="text-muted mt-3">{t("images.delete.more")}</p>}
    </>
  );
}
