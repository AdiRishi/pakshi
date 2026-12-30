import { StaffRefusal } from "@repo/staff-client";
import { Dialog, Loaded, Mark, Notice, useFormat, type Action } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { Download, ExternalLink, Eye, FilePen } from "lucide-react";
import { useState } from "react";

import { Anchor } from "../components/anchor.tsx";
import { useFullDay } from "../format/dates.ts";
import { useWords } from "../i18n/words.ts";
import { backToList, wayOf } from "../lists/way.ts";
import { useCan } from "../shell/me.ts";
import { NotFound } from "../shell/not-found.tsx";
import { Page } from "../shell/page.tsx";
import { useSite } from "../shell/site.ts";
import { CorrectInvoice } from "./correct.tsx";
import { Credits } from "./credits.tsx";
import { invoiceQuery, looksAgainAfter, standingOfInvoice, type Invoice } from "./data.ts";
import { IssuedDocument } from "./issued-document.tsx";
import { useLeft } from "./left.ts";
import { IssuerTerms, Office, Sale, StoredCopy } from "./origins.tsx";
import { Paper } from "./paper.tsx";
import { StandingMark } from "./standing.tsx";
import { wayName } from "./way.ts";
import { words } from "./words.ts";

function useBack() {
  const { title } = useWords(words);
  return {
    label: title,
    link: <Link to="/payments/invoices" {...backToList(wayName)} />,
  };
}

export function InvoicePage() {
  const { title } = useWords(words);
  const { id } = getRouteApi("/studio/payments/invoices/$id").useParams();
  const back = useBack();
  const query = useQuery({
    ...invoiceQuery(id),
    refetchInterval: ({ state: { data } }) => {
      const next = data ? looksAgainAfter([standingOfInvoice(data)]) : Infinity;
      return Number.isFinite(next) && next;
    },
  });
  if (query.error instanceof StaffRefusal && query.error.code === "not_found") return <NotFound />;
  if (query.data) return <OneInvoice key={id} invoice={query.data} />;
  return (
    <Page title={title} back={back}>
      <Loaded from={query}>{() => null}</Loaded>
    </Page>
  );
}

/** One document as it was issued, beside where it comes from and whether its buyer can have it. */
function OneInvoice({ invoice }: { invoice: Invoice }) {
  const text = useWords(words);
  const day = useFullDay();
  const back = useBack();
  const [isLooking, setIsLooking] = useState(false);
  const [isCorrecting, setIsCorrecting] = useState(false);
  const { id, number, url, document, html, isReady, isReplaced } = invoice;
  const standing = standingOfInvoice(invoice);
  const can = useCan();
  const { shop } = useSite();
  const isShopSale = invoice.source === "shop";
  const mayCorrect = isShopSale
    ? shop !== null && can("orders.edit")
    : invoice.source === "payments" && can("payments.record");
  const left = useLeft(invoice);
  // While a tax office may have it already, another one for the same sale could count twice.
  const canCorrect =
    mayCorrect &&
    document.kind === "invoice" &&
    !isReplaced &&
    left !== 0 &&
    (isReady || standing === "rejected");
  // The buyer of an order stays as they are, so its invoice can only name a company instead.
  const onlyToCompany = isShopSale && document.buyer.kind === "individual";
  const correct = {
    label: onlyToCompany ? text.billCompany : text.correct,
    icon: <FilePen aria-hidden />,
    onAction: () => setIsCorrecting(true),
  };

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
        <>
          <StandingMark standing={standing} />
          {isReplaced && <Mark>{text.replaced}</Mark>}
        </>
      }
      facts={text.issuedOn(document.kind, day(document.issuedOn), document.buyer.name)}
      beside={{
        previous: beside(ids[at - 1], text.previous),
        next: beside(ids[at + 1], text.next),
      }}
      actions={
        isReady
          ? [
              {
                label: text.downloadPdf,
                icon: <Download aria-hidden />,
                link: <Anchor href={`${url}/pdf`} target="_blank" />,
              },
            ]
          : []
      }
      more={[
        [
          ...(isReady
            ? [
                {
                  label: text.seePaper,
                  icon: <Eye aria-hidden />,
                  onAction: () => setIsLooking(true),
                },
                {
                  label: text.seePage,
                  icon: <ExternalLink aria-hidden />,
                  link: <Anchor href={url} target="_blank" />,
                },
              ]
            : []),
          ...(canCorrect ? [correct] : []),
        ],
      ]}
      aside={
        <>
          <Sale invoice={invoice} />
          <IssuerTerms invoice={invoice} />
          <Office invoice={invoice} />
          <StoredCopy invoice={invoice} />
        </>
      }
    >
      <WhatNext invoice={invoice} {...(canCorrect && { correct })} />
      <IssuedDocument invoice={invoice} />
      <Credits invoice={invoice} />
      {isCorrecting && <CorrectInvoice invoice={invoice} onClose={() => setIsCorrecting(false)} />}
      <Dialog isOpen={isLooking} onOpenChange={setIsLooking} title={number} isWide>
        <Paper html={html} title={text.paper} />
      </Dialog>
    </Page>
  );
}

/** Why the buyer can't have it yet, and whether anybody has to do something. */
function WhatNext({ invoice, correct }: { invoice: Invoice; correct?: Action }) {
  const text = useWords(words);
  const { momentInside } = useFormat();
  const { fiscalisation, isReady, isReplaced } = invoice;
  if (isReady) return null;
  switch (fiscalisation?.status) {
    case "pending":
      return (
        <Notice tone="waiting" title={text.pendingTitle}>
          {text.pendingWhy(fiscalisation.authority)}
        </Notice>
      );
    case "unknown":
      return (
        <Notice tone="waiting" title={text.unknownTitle}>
          {text.unknownWhy(fiscalisation.authority, momentInside(fiscalisation.at))}
        </Notice>
      );
    case "rejected":
      return (
        <Notice
          tone={isReplaced ? "neutral" : "bad"}
          title={text.rejectedTitle}
          actions={correct ? [correct] : []}
        >
          <p className="font-medium">{fiscalisation.reason}</p>
          {isReplaced ? text.rejectedReplaced : correct ? text.rejectedCorrect : text.rejectedAsk}
        </Notice>
      );
    default:
      return <Notice title={text.archivingTitle}>{text.archivingWhy}</Notice>;
  }
}
