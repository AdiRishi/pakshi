import { useNavigate } from "@tanstack/react-router";
import { HandHelping, PackageCheck, Send } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../components/button.tsx";
import { TextField } from "../../components/field.tsx";
import { Alert } from "../../components/states.tsx";
import { toasts } from "../../components/toasts.tsx";
import { useExplain } from "../../errors.ts";
import { linkClass } from "../../fields/show.tsx";
import { formatMoment } from "../../format/dates.ts";
import { useClock } from "../../shell/site.ts";
import type { Order } from "../data.ts";
import { CorrectTracking } from "./correct-tracking.tsx";
import { useStep } from "./use-step.ts";

interface StepProps {
  order: Order;
  /** The order to go on with after this one. */
  next: string | undefined;
}

/** What mostly comes next for an order. */
export function NextStep(props: StepProps) {
  const { status, collects } = props.order;
  if (status === "ready") return <Collected order={props.order} />;
  if (status === "paid") return collects ? <Ready {...props} /> : <SendIt {...props} />;
  if (status === "sent") return <Tracking order={props.order} />;
  return null;
}

/** Goes on with the next order that waits, and says what happened to this one. */
function useGoOn({ order: { id }, next }: StepProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  return (title: string) => {
    const look = () => navigate({ to: "/shop/orders/$id", params: { id } }).catch(reportError);
    toasts.add({
      title,
      actionProps: {
        children: t("orders.lookAgain"),
        onClick: () => {
          look().catch(reportError);
        },
      },
    });
    navigate(
      next === undefined
        ? { to: "/shop/orders" }
        : { to: "/shop/orders/$id", params: { id: next } },
    ).catch(reportError);
  };
}

function SendIt({ order, next }: StepProps) {
  const { t } = useTranslation();
  const explain = useExplain();
  const [link, setLink] = useState(order.trackingUrl ?? "");
  const { id, number, buyer } = order;
  const goOn = useGoOn({ order, next });
  const send = useStep("shop.mark_sent", () =>
    goOn(t("orders.isSent", { number, name: buyer.name })),
  );
  return (
    <form
      noValidate
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!send.isPending) send.mutate({ id, trackingUrl: link.trim() || null });
      }}
    >
      <TextField
        label={t("orders.tracking")}
        tag={t("fields.optional")}
        help={t("orders.trackingHelp")}
        type="url"
        inputMode="url"
        autoComplete="off"
        value={link}
        onChange={({ target }) => setLink(target.value)}
        error={send.error ? explain(send.error) : undefined}
      />
      <Button type="submit" variant="primary" icon={<Send aria-hidden />} pending={send.isPending}>
        {t("orders.markSent")}
      </Button>
      <p className="text-muted -mt-1 text-sm text-pretty">
        <WhatBuyerHears order={order} first="orders.sendHelp" />
      </p>
    </form>
  );
}

function Ready({ order, next }: StepProps) {
  const { t } = useTranslation();
  const explain = useExplain();
  const { id, number, buyer } = order;
  const goOn = useGoOn({ order, next });
  const ready = useStep("shop.mark_ready", () =>
    goOn(t("orders.isReady", { number, name: buyer.name })),
  );
  const collected = useStep("shop.mark_collected", () => goOn(t("orders.isCollected", { number })));
  const error = ready.error ?? collected.error;
  return (
    <div className="grid gap-3">
      {error && <Alert>{explain(error)}</Alert>}
      <Button
        variant="primary"
        icon={<PackageCheck aria-hidden />}
        pending={ready.isPending}
        onClick={() => ready.mutate({ id })}
      >
        {t("orders.markReady")}
      </Button>
      <p className="text-muted text-sm text-pretty">
        <WhatBuyerHears order={order} first="orders.readyHelp" />
      </p>
      <Button
        icon={<HandHelping aria-hidden />}
        pending={collected.isPending}
        onClick={() => collected.mutate({ id })}
      >
        {t("orders.markCollected")}
      </Button>
    </div>
  );
}

interface WhatBuyerHearsProps {
  order: Order;
  /** What it says while they haven't heard anything about it. */
  first: "orders.sendHelp" | "orders.readyHelp";
}

function WhatBuyerHears({ order: { buyer, toldAt }, first }: WhatBuyerHearsProps) {
  const { t } = useTranslation();
  const clock = useClock();
  return toldAt === null
    ? t(first, { name: buyer.name })
    : t("orders.toldAgain", { name: buyer.name, when: formatMoment(toldAt, clock) });
}

function Collected({ order: { id, number } }: { order: Order }) {
  const { t } = useTranslation();
  const explain = useExplain();
  const collected = useStep("shop.mark_collected", () =>
    toasts.add({ title: t("orders.isCollected", { number }) }),
  );
  return (
    <div className="grid gap-3">
      {collected.error && <Alert>{explain(collected.error)}</Alert>}
      <Button
        variant="primary"
        icon={<HandHelping aria-hidden />}
        pending={collected.isPending}
        onClick={() => collected.mutate({ id })}
      >
        {t("orders.markCollected")}
      </Button>
    </div>
  );
}

function Tracking({ order }: { order: Order }) {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const { trackingUrl } = order;
  return (
    <section className="grid justify-items-start gap-2">
      <h2>{t("orders.tracking")}</h2>
      {trackingUrl ? (
        <a href={trackingUrl} target="_blank" rel="noreferrer" className={linkClass}>
          {trackingUrl}
        </a>
      ) : (
        <p className="text-muted">{t("orders.noTracking")}</p>
      )}
      <Button onClick={() => setIsOpen(true)}>
        {t(trackingUrl ? "orders.correctTracking" : "orders.addTracking")}
      </Button>
      {isOpen && <CorrectTracking order={order} onClose={() => setIsOpen(false)} />}
    </section>
  );
}
