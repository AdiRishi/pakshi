import { useTranslation } from "react-i18next";

import { Mark, type Tone } from "../../components/mark.tsx";
import type { OrderStatus } from "../data.ts";

const tones: Record<OrderStatus, Tone> = {
  started: "off",
  unpaid: "waiting",
  to_send: "attention",
  to_collect: "attention",
  ready: "waiting",
  sent: "good",
  collected: "good",
  cancelled: "off",
};

export function OrderMark({ status }: { status: OrderStatus }) {
  const { t } = useTranslation();
  return <Mark tone={tones[status]}>{t(`orders.status.${status}`)}</Mark>;
}
