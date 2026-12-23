import type { OrderLink } from "@pakshi/staff";
import { useMutation } from "@tanstack/react-query";
import { Copy, Check } from "lucide-react";
import { useTranslation } from "react-i18next";

import { api, describeError } from "../api.ts";
import { Button } from "../components/button.tsx";
import { useCopy } from "../components/copy-button.tsx";
import { Dialog, DialogActions } from "../components/dialog.tsx";
import { TextField } from "../components/field.tsx";
import { Alert } from "../components/states.tsx";
import { formatMoment } from "../format.ts";
import { useLocale } from "../i18n/index.ts";

export function LinkDialog({ orderId, onClose }: { orderId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const issue = useMutation({ mutationFn: () => api.orders.issueLink({ orderId }) });
  if (issue.data) return <IssuedLink link={issue.data} onClose={onClose} />;
  return (
    <Dialog
      open
      onClose={onClose}
      title={t("orders.link.title")}
      description={t("orders.link.help")}
    >
      {(issue.isError || issue.data === null) && (
        <div className="mt-5">
          <Alert>{issue.error ? describeError(t, issue.error) : t("error.missing")}</Alert>
        </div>
      )}
      <DialogActions>
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <Button variant="primary" pending={issue.isPending} onClick={() => issue.mutate()}>
          {t("orders.link.create")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function IssuedLink({ link, onClose }: { link: OrderLink; onClose: () => void }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const { copied, copy } = useCopy(`${link.orderId}\n${link.token}`);
  return (
    <Dialog
      open
      modal="alert"
      onClose={onClose}
      title={t("orders.link.ready")}
      description={t("orders.link.readyHelp", { when: formatMoment(link.expiresAt, locale) })}
    >
      <output className="sr-only">{copied && t("common.copied")}</output>
      <div className="mt-5 grid gap-4">
        <TextField
          label={t("orders.orderId")}
          readOnly
          value={link.orderId}
          onFocus={({ target }) => target.select()}
        />
        <TextField
          label={t("orders.link.token")}
          readOnly
          value={link.token}
          onFocus={({ target }) => target.select()}
        />
      </div>
      <DialogActions>
        <Button onClick={onClose}>{t("team.done")}</Button>
        <Button
          variant="primary"
          icon={copied ? <Check aria-hidden /> : <Copy aria-hidden />}
          onClick={copy}
        >
          {t(copied ? "common.copied" : "orders.link.copy")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
