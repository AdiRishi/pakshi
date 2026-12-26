import { StaffRefusal } from "@repo/staff-client";
import {
  Dialog,
  Facts,
  LinkList,
  Loaded,
  Mark,
  Notice,
  Page,
  Section,
  TextLink,
  useFormat,
} from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { Download, ExternalLink, Eye, FilePen } from "lucide-react";
import { useState } from "react";

import { Anchor } from "../components/anchor.tsx";
import { usePreviewRoom } from "../components/use-width.ts";
import { useWords } from "../i18n/words.ts";
import { wayOf } from "../lists/way.ts";
import { NotFound } from "../shell/not-found.tsx";
import { CorrectInvoice } from "./correct.tsx";
import { invoiceQuery, type Invoice } from "./data.ts";
import { Paper } from "./paper.tsx";
import { wayName } from "./way.ts";
import { words } from "./words.ts";

function useBack() {
  const { title } = useWords(words);
  return {
    label: title,
    link: <Link to="/payments/invoices" search={wayOf(wayName)?.address ?? {}} />,
  };
}

export function InvoicePage() {
  const { title } = useWords(words);
  const { id } = getRouteApi("/studio/payments/invoices/$id").useParams();
  const back = useBack();
  const query = useQuery(invoiceQuery(id));
  if (query.error instanceof StaffRefusal && query.error.code === "not_found") return <NotFound />;
  if (query.data) return <OneInvoice key={id} invoice={query.data} />;
  return (
    <Page title={title} back={back}>
      <Loaded from={query}>{() => null}</Loaded>
    </Page>
  );
}

/** One document as it was issued, beside what the buyer sees. */
function OneInvoice({ invoice }: { invoice: Invoice }) {
  const text = useWords(words);
  const { day } = useFormat();
  const back = useBack();
  const hasRoom = usePreviewRoom();
  const [isLooking, setIsLooking] = useState(false);
  const [isCorrecting, setIsCorrecting] = useState(false);
  const { id, number, url, document, html, isRegistering } = invoice;
  const isInvoice = document.kind === "invoice";
  const canCorrect = isInvoice && !invoice.isReplaced && invoice.source === "payments";

  const ids = wayOf(wayName)?.ids ?? [];
  const at = ids.indexOf(id);
  const beside = (other: string | undefined, label: string) =>
    at < 0 || other === undefined
      ? undefined
      : { label, link: <Link to="/payments/invoices/$id" params={{ id: other }} /> };

  return (
    <Page
      title={number}
      back={back}
      state={
        <Mark tone={isRegistering ? "waiting" : "neutral"}>
          {isRegistering
            ? text.registering
            : invoice.isReplaced
              ? text.replaced
              : isInvoice
                ? text.invoice
                : text.creditNote}
        </Mark>
      }
      facts={text.issuedOn(day(document.issuedOn), document.buyer.name)}
      beside={{
        previous: beside(ids[at - 1], text.previous),
        next: beside(ids[at + 1], text.next),
      }}
      actions={
        isRegistering
          ? []
          : [
              {
                label: text.downloadPdf,
                icon: <Download aria-hidden />,
                link: <Anchor href={`${url}/pdf`} target="_blank" />,
              },
            ]
      }
      more={[
        [
          ...(hasRoom
            ? []
            : [
                {
                  label: text.seePaper,
                  icon: <Eye aria-hidden />,
                  onAction: () => setIsLooking(true),
                },
              ]),
          ...(canCorrect
            ? [
                {
                  label: text.correct,
                  icon: <FilePen aria-hidden />,
                  onAction: () => setIsCorrecting(true),
                },
              ]
            : []),
          ...(isRegistering
            ? []
            : [
                {
                  label: text.seePage,
                  icon: <ExternalLink aria-hidden />,
                  link: <Anchor href={url} target="_blank" />,
                },
              ]),
        ],
      ]}
      preview={hasRoom ? <Paper html={html} title={text.paper} /> : null}
    >
      {isRegistering && (
        <Notice tone="waiting" title={text.registering}>
          {text.registeringWhy}
        </Notice>
      )}
      <Details invoice={invoice} />
      <Lines invoice={invoice} />
      <Belongs invoice={invoice} />
      {isCorrecting && (
        <CorrectInvoice payment={invoice.sourceId} onClose={() => setIsCorrecting(false)} />
      )}
      <Dialog isOpen={isLooking} onOpenChange={setIsLooking} title={number} isWide>
        <Paper html={html} title={text.paper} />
      </Dialog>
    </Page>
  );
}

const useAmount = ({ document: { currency } }: Invoice) => {
  const { money } = useFormat();
  return (amount: number) => money(amount, currency);
};

function Details({ invoice }: { invoice: Invoice }) {
  const text = useWords(words);
  const { day, number: count } = useFormat();
  const amount = useAmount(invoice);
  const { document, registration, place } = invoice;
  const { seller, buyer, issuedOn, suppliedOn, net, taxes, gross, corrects, replacedBy } = document;
  return (
    <Section title={text.details}>
      <Facts
        items={[
          [text.buyer, buyer.name],
          [text.issuer, seller.legalName],
          [text.day, day(issuedOn)],
          [text.supplied, suppliedOn === issuedOn ? null : day(suppliedOn)],
          [text.place, place],
          [text.corrects, corrects.map((one) => one.number).join(", ")],
          [text.replacedBy, replacedBy],
          [text.registered, registration?.number],
          [text.late, invoice.isLate ? text.lateWhy : null],
          [text.net, amount(net)],
          ...taxes.map(
            (tax) => [`${tax.name} ${count(tax.rate / 10_000)}%`, amount(tax.amount)] as const,
          ),
          [text.gross, <strong key="gross">{amount(gross)}</strong>],
        ]}
      />
    </Section>
  );
}

function Lines({ invoice }: { invoice: Invoice }) {
  const text = useWords(words);
  const amount = useAmount(invoice);
  const { kind, lines } = invoice.document;
  return (
    <Section title={kind === "invoice" ? text.lines : text.linesBack}>
      <ul className="border-border divide-border divide-y border-y">
        {lines.map(({ source, title, detail, quantity, unit, gross }) => (
          <li
            key={source}
            data-line
            className="flex flex-wrap items-baseline justify-between gap-x-4 py-2.5"
          >
            <span className="min-w-0">
              <span className="wrap-anywhere">
                {quantity > 1 || unit ? `${[quantity, unit].filter(Boolean).join(" ")} × ` : ""}
                {title}
              </span>{" "}
              {detail && <span className="text-muted-foreground block">{detail}</span>}
            </span>
            <span className="tabular-nums">{amount(gross)}</span>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** The payment, and the other documents about it. */
function Belongs({ invoice }: { invoice: Invoice }) {
  const text = useWords(words);
  const { day, money } = useFormat();
  const { source, sourceId, related, document } = invoice;
  const payment = <Link to="/payments/$id" params={{ id: sourceId }} />;
  return (
    <>
      {related.length > 0 && (
        <Section title={text.related}>
          <LinkList
            label={text.related}
            rows={related.map(({ id, kind, number, issuedOn, gross: { $money } }) => ({
              id,
              label: `${kind === "invoice" ? text.invoice : text.creditNote} ${number}`,
              link: <Link to="/payments/invoices/$id" params={{ id }} />,
              detail: day(issuedOn),
              end: $money === null ? undefined : money(...$money),
            }))}
          />
        </Section>
      )}
      {source === "payments" && (
        <Section
          title={document.kind === "invoice" ? text.neverChanges : text.payment}
          {...(document.kind === "invoice" && { description: text.neverChangesWhy })}
        >
          <p>
            <TextLink link={payment}>{text.seePayment}</TextLink>
          </p>
        </Section>
      )}
    </>
  );
}
