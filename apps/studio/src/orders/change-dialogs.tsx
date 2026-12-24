import type { StaffOrder as Order } from "@pakshi/staff";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { describeError } from "../api.ts";
import { Button } from "../components/button.tsx";
import { Checkbox } from "../components/checkbox.tsx";
import { Dialog, DialogActions } from "../components/dialog.tsx";
import { TextField } from "../components/field.tsx";
import { FormDialog } from "../components/form-dialog.tsx";
import { Alert } from "../components/states.tsx";
import { useLocale } from "../i18n/index.ts";
import { maxName } from "../store/catalogue.ts";
import { useOrderChange } from "./data.ts";
import { addressText } from "./workflow.ts";

interface ChangeDialogProps {
  order: Order;
  onClose: () => void;
}

export function useChange({ order, onClose }: ChangeDialogProps) {
  const { t } = useTranslation();
  const change = useOrderChange(order.orderId, onClose);
  const status = change.data?.status;
  // A retry after a lost reply must repeat the reviewed revision, even if the page has refreshed.
  const [reviewed, setReviewed] = useState(order);
  if (status === "conflict" && order.revision !== reviewed.revision) setReviewed(order);
  const problem = change.error
    ? describeError(t, change.error)
    : status && status !== "updated"
      ? t(`orders.problem.${status}`)
      : undefined;
  return { ...change, order: reviewed, problem };
}

/** Goods to tick off while they go in the parcel. */
export function PackDialog({ order, onClose }: ChangeDialogProps) {
  const { t } = useTranslation();
  const change = useChange({ order, onClose });
  const [packed, setPacked] = useState<readonly string[]>([]);
  const [checked, setChecked] = useState(false);
  const { orderId, revision, terms } = change.order;
  const goods = terms.lines.filter(({ kind }) => kind === "physical");
  const complete = packed.length === goods.length;

  return (
    <FormDialog
      title={t("orders.pack.title")}
      description={t("orders.pack.help")}
      action={t("orders.action.pack")}
      pending={change.isPending}
      problem={change.problem}
      onClose={onClose}
      onSubmit={() => {
        setChecked(true);
        if (complete) change.mutate({ orderId, revision, action: "pack" });
      }}
    >
      <div className="grid gap-4">
        {goods.map(({ variantId, title, variantTitle, sku, quantity }) => {
          const done = packed.includes(variantId);
          return (
            <Checkbox
              key={variantId}
              label={t("orders.pack.line", { quantity, title })}
              help={[variantTitle, sku].filter(Boolean).join(", ") || undefined}
              checked={done}
              invalid={checked && !done}
              onChange={(on) =>
                setPacked(on ? [...packed, variantId] : packed.filter((id) => id !== variantId))
              }
            />
          );
        })}
      </div>
      <output className={checked && !complete ? "text-danger" : "text-muted"}>
        {t("orders.pack.progress", { done: packed.length, total: goods.length })}
      </output>
    </FormDialog>
  );
}

export function DispatchDialog({ order, onClose }: ChangeDialogProps) {
  const { t } = useTranslation();
  const change = useChange({ order, onClose });
  const [text, setText] = useState("");
  const locale = useLocale();
  const { orderId, revision, terms } = change.order;
  const tracking = text.trim();
  return (
    <FormDialog
      title={t("orders.dispatch.title")}
      description={t("orders.dispatch.help")}
      action={t("orders.action.dispatch")}
      pending={change.isPending}
      problem={change.problem}
      onClose={onClose}
      onSubmit={() =>
        change.mutate({ orderId, revision, action: "dispatch", ...(tracking && { tracking }) })
      }
    >
      <address className="bg-mist rounded-lg px-3.5 py-3 wrap-anywhere whitespace-pre-line not-italic">
        {addressText(terms.delivery, locale)}
      </address>
      <TextField
        label={t("orders.dispatch.trackingOptional")}
        help={t("orders.dispatch.trackingHelp")}
        value={text}
        maxLength={maxName}
        autoComplete="off"
        spellCheck={false}
        onChange={({ target }) => setText(target.value)}
      />
    </FormDialog>
  );
}

export function TrackDialog({ order, onClose }: ChangeDialogProps) {
  const { t } = useTranslation();
  const change = useChange({ order, onClose });
  const [text, setText] = useState(order.tracking ?? "");
  const [checked, setChecked] = useState(false);
  const { orderId, revision } = change.order;
  const tracking = text.trim();
  return (
    <FormDialog
      title={t(order.tracking ? "orders.action.trackAgain" : "orders.action.track")}
      action={t("orders.track.save")}
      pending={change.isPending}
      problem={change.problem}
      onClose={onClose}
      onSubmit={() => {
        setChecked(true);
        if (tracking) change.mutate({ orderId, revision, action: "track", tracking });
      }}
    >
      <TextField
        label={t("orders.tracking")}
        value={text}
        maxLength={maxName}
        autoComplete="off"
        spellCheck={false}
        onChange={({ target }) => setText(target.value)}
        error={checked && !tracking ? t("orders.track.required") : undefined}
      />
    </FormDialog>
  );
}

type ConfirmDialogProps = ChangeDialogProps & { action: "collect" | "deliver" | "cancel" };

export function ConfirmDialog({ order, action, onClose }: ConfirmDialogProps) {
  const { t } = useTranslation();
  const change = useChange({ order, onClose });
  const { orderId, revision, terms } = change.order;
  const restocks = action === "cancel" && terms.stockedBy !== null;
  return (
    <Dialog
      open
      modal="alert"
      onClose={onClose}
      title={t(`orders.${action}.title`)}
      description={t(restocks ? "orders.cancel.stockedHelp" : `orders.${action}.help`)}
    >
      {change.problem && (
        <div className="mt-5">
          <Alert>{change.problem}</Alert>
        </div>
      )}
      <DialogActions>
        <Button onClick={onClose}>
          {t(action === "cancel" ? "orders.cancel.keep" : "common.cancel")}
        </Button>
        <Button
          variant={action === "cancel" ? "danger" : "primary"}
          pending={change.isPending}
          onClick={() => change.mutate({ orderId, revision, action })}
        >
          {t(`orders.action.${action}`)}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
