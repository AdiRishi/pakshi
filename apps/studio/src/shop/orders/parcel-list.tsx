import {
  ActionMenu,
  CopyButton,
  Disclosure,
  Mark,
  Section,
  TextLink,
  toast,
  useFormat,
  useNow,
} from "@repo/ui";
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
import { useWords } from "../../i18n/words.ts";
import { useMoney } from "../../money/names.ts";
import { useCan } from "../../shell/me.ts";
import { type Booking, usePacking } from "../couriers/data.ts";
import { usePrintLabel } from "../couriers/print-label.ts";
import { useCancelLabel } from "../couriers/use-cancel-label.ts";
import { WithCourier } from "../couriers/with-courier.tsx";
import type { Order } from "../data.ts";
import { mostItems, useItems, useLocations } from "../stock/items.ts";
import { useThings } from "../things.ts";
import { CameBack } from "./came-back.tsx";
import { CorrectTracking } from "./correct-tracking.tsx";
import { packingWords } from "./packing-words.ts";
import { contentsOf } from "./pieces.tsx";
import { useOrderCall } from "./use-order-call.ts";
import { nameOf } from "./use-queue.ts";
import { words } from "./words.ts";

export type Parcel = Order["parcels"][number];

/** An email queued for an earlier step does not count. */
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
  if (order.status === "collected")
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
  back: <Undo2 aria-hidden />,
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
  const pack = useWords(packingWords);
  const late = parcel.lateDeliveryAt;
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
  const { inside: contents } = contentsOf(order, things);
  const unfit = things.reduce((sum, one) => sum + one.unfit, 0);
  const report = (to: "sent" | "delivered" | "refused" | "lost" | "back") => ({
    label: text.reports[to],
    icon: reportIcons[to],
    onAction: async () => {
      await call("orders.report", { id: order.id, parcel: number, state: to });
      toast.success(text.isReported);
    },
  });
  const returned = things.some((item) => item.returned > 0);
  const others = (["delivered", "refused", "lost", "sent"] as const).filter(
    (to) =>
      to !== state &&
      (decided === null || to === "lost" || to === "delivered") &&
      (late === null || (to !== "lost" && to !== "delivered")),
  );
  return (
    <li className="flex items-start gap-3 py-3">
      <div className="grid min-w-0 flex-1 gap-1 wrap-anywhere">
        {!isOnly && (
          <p>
            <strong>{text.parcel(number)}</strong> {describe(contents)}
          </p>
        )}
        <p>
          {text.sentAt(momentInside(sentAt))}.{" "}
          {isTold ? text.told : now - sentAt < aMinute ? text.isTold : text.wasNotTold}
        </p>
        {parcel.courier && !booking && <p>{parcel.courier}</p>}
        {late !== null ? (
          <p>
            <Mark tone="waiting">{pack.late(momentInside(late))}</Mark>
          </p>
        ) : (
          state !== "sent" &&
          state !== "packed" && (
            <p>
              <Mark tone={state === "delivered" ? "good" : "bad"}>
                {text.reportedAt[state](momentInside(parcel.reportedAt ?? sentAt))}
              </Mark>
            </p>
          )
        )}
        {collect?.$money &&
          (parcel.latePaymentId ||
            (order.status !== "cancelled" && (state === "sent" || state === "delivered"))) && (
            <p>{(state === "sent" ? text.collectsCash : text.broughtCash)(money(collect))}</p>
          )}
        {booking && <WithCourier parcel={parcel} booking={booking} />}
        {state === "back" && !isUnseen && unfit > 0 && <p>{text.unfit(unfit)}</p>}
        {decided && (
          <p className="text-muted-foreground">
            {decided === "cancelled" && late !== null
              ? text.arrivedCancelled
              : text.decided[decided]}
          </p>
        )}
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
        <History parcel={parcel} />
      </div>
      {canSend && (
        <ActionMenu
          variant="quiet"
          label={text.parcelActions(number)}
          groups={[
            [
              ...(late === null || returned
                ? []
                : [
                    {
                      ...report(state === "back" ? "back" : "lost"),
                      label: pack.correct,
                      asks: {
                        kind: "stop" as const,
                        question: state === "back" ? pack.returned : pack.lost,
                        consequence: pack.reverse,
                        confirm: pack.correct,
                      },
                    },
                  ]),
              ...others.map(report),
              ...(returned
                ? []
                : [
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
                  ]),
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
                      toast.success(
                        (isTold ? text.isTakenBackLate : text.isTakenBack)(nameOf(order)),
                      );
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

function History({ parcel }: { parcel: Parcel }) {
  const [open, setOpen] = useState(false);
  const text = useWords(packingWords);
  const order = useWords(words);
  const { moment } = useFormat();
  const stock = useCan()("stock.edit") && parcel.picks.length > 0;
  const { address, observations, trackingHistory } = parcel;
  if (!address && !stock && !observations.length && !trackingHistory.length) return null;
  return (
    <Disclosure title={text.history} isOpen={open} onOpenChange={setOpen}>
      <div className="grid gap-2 py-2">
        {address && (
          <p>
            {text.destination} · {address.lines.join(", ")}
          </p>
        )}
        {open && stock && <Picks picks={parcel.picks} />}
        {trackingHistory.map(({ tracking, trackingUrl, changedAt }, index) => (
          <p key={index}>
            {moment(changedAt)} · {order.tracking} · {tracking ?? trackingUrl ?? order.noTracking}
          </p>
        ))}
        {observations.map(({ state, at, applied }, index) => (
          <p key={index}>
            {moment(at)} · {text.event[state]}
            {!applied && ` · ${text.ignored}`}
          </p>
        ))}
      </div>
    </Disclosure>
  );
}

function Picks({ picks }: Pick<Parcel, "picks">) {
  const text = useWords(packingWords);
  const locations = useLocations();
  const { itemOf } = useItems([...new Set(picks.map(({ item }) => item))].slice(0, mostItems));
  return (
    <div>
      <strong>{text.picked}</strong>
      {picks.map(({ item, location, units }) => (
        <p key={JSON.stringify([item, location])}>
          {units} × {itemOf(item)?.name ?? item} · {locations.nameOf(location)}
        </p>
      ))}
    </div>
  );
}
