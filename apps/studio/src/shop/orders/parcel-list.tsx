import { ActionMenu, CopyButton, Section, TextLink, toast, useFormat } from "@repo/ui";
import { Pencil, Printer, RotateCcw } from "lucide-react";
import { useState } from "react";

import { Anchor } from "../../components/anchor.tsx";
import { useNow } from "../../format/now.ts";
import { useWords } from "../../i18n/words.ts";
import { useCan } from "../../shell/me.ts";
import type { Order } from "../data.ts";
import { useThings } from "../things.ts";
import { CorrectTracking } from "./correct-tracking.tsx";
import { useOrderCall } from "./use-order-call.ts";
import { nameOf } from "./use-queue.ts";
import { words } from "./words.ts";

export type Parcel = Order["parcels"][number];

/** When the buyer got the email about the last step. One about a step before doesn't count. */
export const whenTold = ({ toldAt }: Parcel, stepAt: number | null) =>
  toldAt !== null && stepAt !== null && toldAt >= stepAt ? toldAt : null;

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
  const [first] = sent;
  if (!first) return null;
  if (first.state === "delivered")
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
            isOnly={isOnly}
            onPrint={onPrint}
          />
        ))}
      </ul>
    </Section>
  );
}

interface OneParcelProps extends ParcelListProps {
  parcel: Parcel;
  /** Everything is in it, so it needs no name and no contents. */
  isOnly: boolean;
}

function OneParcel({ order, parcel, isOnly, onPrint }: OneParcelProps) {
  const text = useWords(words);
  const { momentInside } = useFormat();
  const now = useNow();
  const canSend = useCan()("orders.fulfil");
  const describe = useThings();
  const call = useOrderCall();
  const [isCorrecting, setIsCorrecting] = useState(false);
  const { id, number, sentAt, tracking, trackingUrl, things } = parcel;
  if (sentAt === null) return null;
  const isTold = whenTold(parcel, sentAt) !== null;
  const contents = order.lines.flatMap((line) => {
    const quantity = things.find((one) => one.line === line.id)?.quantity ?? 0;
    return quantity > 0 ? [{ ...line, quantity }] : [];
  });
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
      {canSend && order.status !== "cancelled" && (
        <ActionMenu
          variant="quiet"
          label={text.parcelActions(number)}
          groups={[
            [
              {
                label: text.printSlip,
                icon: <Printer aria-hidden />,
                onAction: () => onPrint(id),
              },
              {
                label: tracking || trackingUrl ? text.correct : text.add,
                icon: <Pencil aria-hidden />,
                onAction: () => setIsCorrecting(true),
              },
              {
                label: text.not.sent,
                icon: <RotateCcw aria-hidden />,
                onAction: async () => {
                  await call("orders.step_back", { id: order.id, parcel: id, from: "sent" });
                  toast.success(text.isTakenBack(nameOf(order)));
                },
              },
            ],
          ]}
        />
      )}
      <CorrectTracking
        order={order}
        parcel={parcel}
        isOpen={isCorrecting}
        onOpenChange={setIsCorrecting}
      />
    </li>
  );
}
