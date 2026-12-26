import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Checkbox } from "../../components/checkbox.tsx";
import { FormDialog } from "../../components/dialog.tsx";
import { TextField } from "../../components/field.tsx";
import { toasts } from "../../components/toasts.tsx";
import { useExplain } from "../../errors.ts";
import type { Order } from "../data.ts";
import { useShopCall } from "../use-shop-call.ts";

export function CorrectTracking({ order, onClose }: { order: Order; onClose: () => void }) {
  const { t } = useTranslation();
  const explain = useExplain();
  const { id, buyer, trackingUrl } = order;
  const [link, setLink] = useState(trackingUrl ?? "");
  const [tellBuyer, setTellBuyer] = useState(true);
  const correct = useShopCall("orders.correct_tracking", () => {
    toasts.add({ title: t("common.saved") });
    onClose();
  });
  return (
    <FormDialog
      title={t(trackingUrl ? "orders.correctTracking" : "orders.addTracking")}
      action={t("common.save")}
      pending={correct.isPending}
      onClose={onClose}
      onSubmit={() => correct.mutate({ id, trackingUrl: link.trim() || null, tellBuyer })}
    >
      <TextField
        label={t("orders.tracking")}
        help={t("orders.trackingHelp")}
        type="url"
        inputMode="url"
        autoComplete="off"
        value={link}
        onChange={({ target }) => setLink(target.value)}
        error={correct.error ? explain(correct.error) : undefined}
      />
      <Checkbox
        label={t("orders.tellAgain", { name: buyer.name })}
        help={t("orders.tellAgainHelp")}
        checked={tellBuyer}
        onChange={setTellBuyer}
      />
    </FormDialog>
  );
}
