import { Facts, Mark, Section, TextLink, useFormat, type Tone } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { ask } from "../api.ts";
import { useFullDay } from "../format/dates.ts";
import { useWords } from "../i18n/words.ts";
import { PaymentMark } from "../money/marks.tsx";
import { useCan } from "../shell/me.ts";
import { useSite } from "../shell/site.ts";
import { useCountryName } from "../shop/countries.ts";
import type { Invoice } from "./data.ts";
import { words } from "./words.ts";

interface PartProps {
  invoice: Invoice;
}

/** The order and the payment that it was issued for. */
export function Sale({ invoice: { source, sourceId, document } }: PartProps) {
  const text = useWords(words);
  const can = useCan();
  const { shop } = useSite();
  const isOrder = source === "shop" && shop !== null;
  const payment = source === "payments" ? sourceId : document.payment;
  const opensOrder = isOrder && can("orders.read");
  const order = useQuery({
    ...ask("orders.get", { order: sourceId }),
    enabled: opensOrder,
  }).data;
  const paid = useQuery({
    ...ask("money.payment", { id: payment ?? "" }),
    enabled: typeof payment === "string",
  }).data;
  if (!opensOrder && payment === undefined) return null;
  if (!isOrder && payment === null) return null;
  return (
    <Section title={text.sale}>
      <Facts
        items={[
          [
            text.order,
            opensOrder && (
              <TextLink link={<Link to="/orders/$order" params={{ order: sourceId }} />}>
                {order?.number ? text.orderNumber(order.number) : text.seeOrder}
              </TextLink>
            ),
          ],
          [
            text.payment,
            typeof payment === "string" ? (
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <TextLink link={<Link to="/payments/$id" params={{ id: payment }} />}>
                  {text.seePayment}
                </TextLink>
                {paid && <PaymentMark payment={paid} />}
              </span>
            ) : (
              payment === null && text.noPayment
            ),
          ],
        ]}
      />
    </Section>
  );
}

/** Who issued it, with the registration and the rates that counted for this sale. */
export function IssuerTerms({ invoice: { issuerId, document } }: PartProps) {
  const text = useWords(words);
  const day = useFullDay();
  const can = useCan();
  const countryName = useCountryName();
  const { seller, registration, taxOn } = document;
  // Such as "US-WA" for one state.
  const [country = "", region] = registration?.place.split("-") ?? [];
  return (
    <Section title={text.issuerTerms} description={text.issuerWhy}>
      <Facts
        items={[
          [text.company, seller.legalName],
          [seller.taxNumberName, seller.taxNumber],
          [
            text.registeredIn,
            registration === null
              ? text.notRegistered
              : registration && [countryName(country), region].filter(Boolean).join(", "),
          ],
          [text.ratesOf, taxOn && day(taxOn)],
        ]}
      />
      {can("settings.edit") && (
        <p>
          <TextLink link={<Link to="/settings/invoices/$id" params={{ id: issuerId }} />}>
            {text.openIssuer}
          </TextLink>
        </p>
      )}
    </Section>
  );
}

const answerTones = {
  pending: "waiting",
  unknown: "waiting",
  accepted: "good",
  rejected: "bad",
} as const satisfies Record<string, Tone>;

/** What a tax office said, for a site that registers its documents. */
export function Office({ invoice: { fiscalisation } }: PartProps) {
  const text = useWords(words);
  const { moment } = useFormat();
  if (!fiscalisation) return null;
  const { authority, status, at, submission } = fiscalisation;
  return (
    <Section title={text.office}>
      <Facts
        items={[
          [
            text.answer,
            <Mark key="answer" tone={answerTones[status]}>
              {text.answers[status]}
            </Mark>,
          ],
          [text.registered, status === "accepted" && fiscalisation.registration.number],
          [text.why, status === "rejected" && fiscalisation.reason],
          [text.when[status], moment(at)],
          [text.sentTo, authority],
          [
            text.reference,
            <span key="reference" className="select-all">
              {submission}
            </span>,
          ],
        ]}
      />
    </Section>
  );
}

/** Whether the copy that can restore this document is safe, and whether the buyer can have it. */
export function StoredCopy({ invoice }: PartProps) {
  const text = useWords(words);
  const day = useFullDay();
  const { isArchived, isReady, isLate, keepUntil, fiscalisation } = invoice;
  return (
    <Section title={text.stored}>
      <Facts
        items={[
          [
            text.copy,
            <Mark key="copy" tone={isArchived ? "good" : "neutral"}>
              {isArchived ? text.isStored : text.isStoring}
            </Mark>,
          ],
          [
            text.buyerOpens,
            isReady ? text.yes : fiscalisation?.status === "rejected" ? text.no : text.notYet,
          ],
          [text.late, isReady && isLate && text.lateWhy],
          [text.keptUntil, day(keepUntil)],
        ]}
      />
    </Section>
  );
}
