import type { Order, OrderTerms } from "@pakshi/orders";

import { dayKey, formatDay } from "../dates";
import type { Locale } from "../locale";
import { formatMoney } from "../money";
import { shopMessages } from "../shop-messages";
import { Stop } from "./stop";

interface Line {
  variantId: string;
  title: string;
  variantTitle?: string | undefined;
  quantity: number;
  unitPrice: number;
  discount?: number | undefined;
  discountLabel?: string | null | undefined;
}

export function OrderLines({ lines, locale }: { lines: readonly Line[]; locale: Locale }) {
  return (
    <ul>
      {lines.map(
        ({ variantId, title, variantTitle, quantity, unitPrice, discount, discountLabel }) => (
          <li
            key={variantId}
            className="border-ink/15 flex items-baseline justify-between gap-6 border-b py-4 first:pt-0"
          >
            <div>
              <p className="text-lg font-bold tracking-tight">
                {quantity > 1 && `${quantity} × `}
                {title}
              </p>
              {variantTitle && variantTitle !== title && (
                <p className="text-slate-700">{variantTitle}</p>
              )}
              {discountLabel && <p className="text-slate-700">{discountLabel}</p>}
            </div>
            <p className="shrink-0 text-lg tabular-nums">
              {formatMoney(unitPrice * quantity - (discount ?? 0), locale)}
            </p>
          </li>
        ),
      )}
    </ul>
  );
}

type Sums = Pick<
  OrderTerms,
  "lines" | "subtotal" | "discount" | "shipping" | "tax" | "taxMode" | "giftCard"
>;

export function Totals({
  sums,
  amount,
  label,
  locale,
}: {
  sums: Omit<Sums, "lines"> & { lines: readonly Pick<Line, "discount">[] };
  amount: number;
  label: string;
  locale: Locale;
}) {
  const t = shopMessages[locale];
  // Each line already shows the discount that belongs to it.
  const inLines = sums.lines.reduce((total, line) => total + (line.discount ?? 0), 0);
  const rows = [
    [t.subtotal, sums.subtotal - inLines],
    [t.discount, inLines - sums.discount],
    [t.shipping, sums.shipping],
    [t.taxAdded, sums.taxMode === "exclusive" ? sums.tax : 0],
    [t.giftCardUsed, -sums.giftCard],
  ] as const;
  const shown = rows.filter(([, pence]) => pence !== 0);
  return (
    <div className="pt-4">
      <dl className="grid gap-2 tabular-nums">
        {shown.length > 1 &&
          shown.map(([name, pence]) => (
            <div key={name} className="flex justify-between gap-6">
              <dt>{name}</dt>
              <dd>{formatMoney(pence, locale)}</dd>
            </div>
          ))}
        <div className="flex items-baseline justify-between gap-6 text-2xl font-bold tracking-tight">
          <dt>{label}</dt>
          <dd>{formatMoney(amount, locale)}</dd>
        </div>
      </dl>
      {sums.taxMode === "inclusive" && sums.tax > 0 && (
        <p className="mt-1 text-right text-slate-700">{t.tax(formatMoney(sums.tax, locale))}</p>
      )}
    </div>
  );
}

export function DeliveryTerms({ delivery }: { delivery: OrderTerms["delivery"] }) {
  if (delivery.kind === "collection") return <p>{delivery.label}</p>;
  const { name, line1, line2, city, region, postalCode } = delivery.address;
  return (
    <>
      <p>{delivery.label}</p>
      <address className="mt-2 not-italic">
        {[name, line1, line2, city, region, postalCode].filter(Boolean).map((part, index) => (
          <span key={index} className="block">
            {part}
          </span>
        ))}
      </address>
    </>
  );
}

function Tracking({ reference, locale }: { reference: string; locale: Locale }) {
  return (
    <p>
      {shopMessages[locale].tracking} <strong>{reference}</strong>
    </p>
  );
}

const journeys = {
  collection: ["placed", "packed", "collected"],
  shipping: ["placed", "packed", "dispatched", "delivered"],
} as const;

export function OrderView({ order, locale }: { order: Order; locale: Locale }) {
  const t = shopMessages[locale];
  const { status, terms, tracking, returned, amount, refunded, createdAt, number } = order;
  const { delivery } = terms;
  const steps: readonly Order["status"][] = journeys[delivery.kind];
  const reached = steps.indexOf(status);
  const ended =
    status === "cancelled" || status === "returned" || status === "partiallyReturned"
      ? t[status]
      : null;
  return (
    <div className="grid gap-x-24 gap-y-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,28rem)]">
      <div>
        {ended ? (
          <p className="mb-3 text-2xl font-bold tracking-[-0.03em]">{ended}</p>
        ) : (
          <ol className="route trail">
            {journeys[delivery.kind].map((step, index) => (
              <Stop
                key={step}
                state={index < reached ? "passed" : index === reached ? "here" : "ahead"}
              >
                <h3>
                  {step === "packed" && delivery.kind === "collection"
                    ? t.readyToCollect
                    : t.steps[step]}
                </h3>
                {step === "packed" && delivery.kind === "collection" && <p>{delivery.label}</p>}
                {step === "dispatched" &&
                  index <= reached &&
                  (tracking ? (
                    <Tracking reference={tracking} locale={locale} />
                  ) : (
                    <p>{t.trackingSoon}</p>
                  ))}
              </Stop>
            ))}
          </ol>
        )}
        {ended && tracking && <Tracking reference={tracking} locale={locale} />}
        {refunded > 0 && (
          <p className="mt-6 text-lg font-bold">{t.refunded(formatMoney(refunded, locale))}</p>
        )}
      </div>
      <div>
        <h3 className="mb-5 text-2xl font-bold tracking-[-0.03em]">{t.whatYouOrdered}</h3>
        <OrderLines lines={terms.lines} locale={locale} />
        <Totals sums={terms} amount={amount} label={t.total} locale={locale} />
        {returned.map(({ variantId, quantity }) => (
          <p key={variantId} className="mt-3">
            {terms.lines.find((line) => line.variantId === variantId)?.title}
            {", "}
            {t.returnedCount(quantity)}
          </p>
        ))}
        <dl className="mt-8 grid gap-5">
          <div>
            <dt className="text-slate-700">{t.deliverTo}</dt>
            <dd className="mt-1">
              <DeliveryTerms delivery={delivery} />
            </dd>
          </div>
          <div>
            <dt className="text-slate-700">{t.reference}</dt>
            <dd className="mt-1 tabular-nums">{number}</dd>
            <dd className="mt-1">
              {t.orderedOn(formatDay(dayKey(new Date(createdAt)), locale, { dateStyle: "long" }))}
            </dd>
          </div>
        </dl>
      </div>
    </div>
  );
}
