import { ActionMenu, CopyButton, Mark, Section, TextLink, toast, useFormat } from "@repo/ui";
import {
  CircleHelp,
  PackageCheck,
  PackageX,
  Pencil,
  Printer,
  RotateCcw,
  ScanBarcode,
  Truck,
  Undo2,
  XCircle,
} from "lucide-react";
import { useState } from "react";

import { Anchor } from "../../components/anchor.tsx";
import { useNow } from "../../format/now.ts";
import { useWords } from "../../i18n/words.ts";
import { useMoney } from "../../money/names.ts";
import { useCan } from "../../shell/me.ts";
import { type Booking, usePacking } from "../couriers/data.ts";
import { usePrintLabel } from "../couriers/print-label.ts";
import { useCancelLabel } from "../couriers/use-cancel-label.ts";
import { WithCourier } from "../couriers/with-courier.tsx";
import type { Order } from "../data.ts";
import { useThings } from "../things.ts";
import { CameBack } from "./came-back.tsx";
import { CorrectTracking } from "./correct-tracking.tsx";
import { useOrderCall } from "./use-order-call.ts";
import { nameOf } from "./use-queue.ts";
import { words } from "./words.ts";

export type Parcel = Order["parcels"][number];

/** When the buyer got the email about the last step. One about a step before doesn't count. */
export const whenTold = ({ toldAt }: Parcel, stepAt: number | null) =>
  toldAt !== null && stepAt !== null && toldAt >= stepAt ? toldAt : null;

/** One that didn't arrive, and nobody has decided what happens with its things. */
export const isUndecided = ({ state, decided }: Parcel) =>
  (state === "back" || state === "lost") && decided === null;

const aMinute = 60_000;

interface ParcelListProps {
  order: Order;
  /** Prints the slip of a parcel once more, by its ID. */
  onPrint: (parcel: string) => Promise<void>;
}

/** The parcels that have left, as the answer for a buyer who calls. */
export function ParcelList({ order, onPrint }: ParcelListProps) {
  const text = useWords(words);
  const { momentInside } = useFormat();
  const sent = order.parcels.filter(({ state }) => state !== "packed");
  const packing = usePacking(order, useCan()("orders.fulfil") && sent.length > 0);
  const [first] = sent;
  if (!first) return null;
  // The buyer came for it.
  if (order.address === null)
    return (
      <Section title={text.whereIsIt}>{text.collectedAt(momentInside(first.sentAt ?? 0))}</Section>
    );
  const isOnly = sent.length === 1 && order.status !== "part_sent";
  return (
    <Section title={isOnly ? text.whereIsIt : text.parcels}>
      <ul aria-label={text.parcels} className="border-border divide-border divide-y border-y">
        {sent.map((parcel) => (
          <OneParcel
            key={parcel.id}
            order={order}
            parcel={parcel}
            booking={packing?.bookings.find((booking) => booking.parcel === parcel.number)}
            isOnly={isOnly}
            onPrint={onPrint}
          />
        ))}
      </ul>
    </Section>
  );
}

const reportIcons = {
  sent: <Truck aria-hidden />,
  delivered: <PackageCheck aria-hidden />,
  refused: <PackageX aria-hidden />,
  lost: <CircleHelp aria-hidden />,
};

interface OneParcelProps extends ParcelListProps {
  parcel: Parcel;
  /** The one whose label is on it. */
  booking: Booking | undefined;
  /** Everything is in it, so it needs no name and no contents. */
  isOnly: boolean;
}

function OneParcel({ order, parcel, booking, isOnly, onPrint }: OneParcelProps) {
  const text = useWords(words);
  const { momentInside } = useFormat();
  const now = useNow();
  const canSend = useCan()("orders.fulfil");
  const describe = useThings();
  const money = useMoney();
  const call = useOrderCall();
  const printLabel = usePrintLabel();
  const cancelLabel = useCancelLabel(order);
  const [open, setOpen] = useState<"tracking" | "back">();
  const close = () => setOpen(undefined);
  const { id, number, state, sentAt, tracking, trackingUrl, things, decided, isUnseen, collect } =
    parcel;
  if (sentAt === null) return null;
  const isTold = whenTold(parcel, sentAt) !== null;
  const contents = order.lines.flatMap((line) => {
    const quantity = things.find((one) => one.line === line.id)?.quantity ?? 0;
    return quantity > 0 ? [{ ...line, quantity }] : [];
  });
  const unfit = things.reduce((sum, one) => sum + one.unfit, 0);
  const report = (to: "sent" | "delivered" | "refused" | "lost") => ({
    label: text.reports[to],
    icon: reportIcons[to],
    onAction: async () => {
      await call("orders.report", { id: order.id, parcel: number, state: to });
      toast.success(text.isReported);
    },
  });
  const others = (["delivered", "refused", "lost", "sent"] as const).filter(
    // Once somebody has decided, it can only turn up or be lost after all.
    (to) => to !== state && (decided === null || to === "lost"),
  );
  return (
    <li className="flex items-start gap-3 py-3">
      <div className="grid min-w-0 flex-1 gap-1">
        {!isOnly && (
          <p>
            <strong>{text.parcel(number)}</strong> {describe(contents)}
          </p>
        )}
        <p>
          {text.sentAt(momentInside(sentAt))}.{" "}
          {isTold ? text.told : now - sentAt < aMinute ? text.isTold : text.wasNotTold}
        </p>
        {state !== "sent" && state !== "packed" && (
          <p>
            <Mark tone={state === "delivered" ? "good" : "bad"}>
              {text.reportedAt[state](momentInside(parcel.reportedAt ?? sentAt))}
            </Mark>
          </p>
        )}
        {collect && order.status !== "cancelled" && (state === "sent" || state === "delivered") && (
          <p>{(state === "sent" ? text.collectsCash : text.broughtCash)(money(collect))}</p>
        )}
        {booking && <WithCourier parcel={parcel} booking={booking} />}
        {state === "back" && !isUnseen && unfit > 0 && <p>{text.unfit(unfit)}</p>}
        {decided && <p className="text-muted-foreground">{text.decided[decided]}</p>}
        {tracking && (
          <p className="flex flex-wrap items-center gap-x-1">
            <span className="text-muted-foreground">{text.tracking}:</span>
            <span className="select-all">{tracking}</span>
            <CopyButton text={tracking} label={text.copyTracking} />
          </p>
        )}
        {trackingUrl && (
          <p>
            <TextLink link={<Anchor href={trackingUrl} target="_blank" />}>{text.follow}</TextLink>
          </p>
        )}
        {!tracking && !trackingUrl && <p className="text-muted-foreground">{text.noTracking}</p>}
      </div>
      {canSend && (
        <ActionMenu
          variant="quiet"
          label={text.parcelActions(number)}
          groups={[
            [
              ...others.map(report),
              {
                label:
                  state !== "back"
                    ? text.reports.back
                    : isUnseen
                      ? text.sayUnfit
                      : text.correctUnfit,
                icon: <Undo2 aria-hidden />,
                onAction: () => setOpen("back"),
              },
            ],
            [
              ...(booking
                ? [
                    {
                      ...printLabel.again(booking.id, nameOf(order)),
                      icon: <ScanBarcode aria-hidden />,
                    },
                  ]
                : []),
              {
                label: text.printSlip,
                icon: <Printer aria-hidden />,
                onAction: () => onPrint(id),
              },
            ],
            state === "sent" && order.status !== "cancelled"
              ? [
                  {
                    label: tracking || trackingUrl ? text.correct : text.add,
                    icon: <Pencil aria-hidden />,
                    onAction: () => setOpen("tracking"),
                  },
                  {
                    label: text.not.sent,
                    icon: <RotateCcw aria-hidden />,
                    onAction: async () => {
                      await call("orders.step_back", { id: order.id, parcel: id, from: "sent" });
                      toast.success(text.isTakenBack(nameOf(order)));
                    },
                  },
                  // Once the courier has it, only the courier can say what happens.
                  ...(booking?.canCancel && (booking.said?.state ?? "waiting") === "waiting"
                    ? [{ ...cancelLabel(booking), icon: <XCircle aria-hidden /> }]
                    : []),
                ]
              : [],
          ]}
        />
      )}
      <CorrectTracking
        order={order}
        parcel={parcel}
        isOpen={open === "tracking"}
        onOpenChange={(isOpen) => setOpen(isOpen ? "tracking" : undefined)}
      />
      {open === "back" && <CameBack order={order} parcel={parcel} onClose={close} />}
    </li>
  );
}
