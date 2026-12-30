import { LinkList, Loaded, Mark, Page } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import type { ReactNode } from "react";

import { ask } from "../../api.ts";
import { hidesAmounts } from "../../fields/values.ts";
import { useWords } from "../../i18n/words.ts";
import { NotFound } from "../../shell/not-found.tsx";
import { useCountryName } from "../../shop/countries.ts";
import { useBackToSettings } from "../back.tsx";
import { ConfirmNumbers } from "./confirm-numbers.tsx";
import { issuersQuery, type Issuer } from "./data.ts";
import { IssuerPage } from "./issuer-page.tsx";
import { FormerIssuer, IssuerOverview } from "./overview.tsx";
import { words } from "./words.ts";

/** What waits is issued one after the other as soon as there is somebody. */
const useIssuers = () =>
  useQuery({
    ...issuersQuery,
    refetchInterval: ({ state: { data } }) => (data?.waiting && data.issuers.length ? 1500 : false),
  });

/** Who issues invoices. Mostly it is one business, and then it is the page. */
export function InvoiceSettings() {
  const text = useWords(words);
  const back = useBackToSettings();
  const countryName = useCountryName();
  const query = useIssuers();
  const [only, ...others] = query.data?.issuers ?? [];
  if (query.data?.toConfirm.length)
    return <ConfirmNumbers issuers={query.data.toConfirm} back={back} />;
  if (query.data && !only)
    return <IssuerPage others={0} waiting={query.data.waiting} back={back} />;
  if (query.data && only && !others.length)
    return <IssuerOverview issuer={only} others={0} waiting={query.data.waiting} back={back} />;
  return (
    <Page
      title={text.title}
      back={back}
      facts={text.titleWhy}
      actions={
        others.length
          ? [
              {
                label: text.add,
                icon: <Plus aria-hidden />,
                link: <Link to="/settings/invoices/new" />,
              },
            ]
          : []
      }
    >
      <Loaded from={query}>
        {({ issuers }) => (
          <div className="max-w-3xl">
            <LinkList
              label={text.title}
              rows={issuers.map(({ id, legalName, next, isMain, place, ...issuer }) => ({
                id,
                label: legalName,
                link: <Link to="/settings/invoices/$id" params={{ id }} />,
                detail: [
                  countryName(place.country),
                  `${issuer.taxNumberName} ${issuer.taxNumber || text.noTaxNumber}`,
                  text.next(next.invoice.number),
                ].join(" · "),
                end: isMain ? <Mark>{text.main}</Mark> : undefined,
              }))}
            />
          </div>
        )}
      </Loaded>
    </Page>
  );
}

function useBackToInvoices() {
  const { title } = useWords(words);
  return { label: title, link: <Link to="/settings/invoices" /> };
}

export function NewIssuer() {
  const back = useBackToInvoices();
  const query = useQuery(issuersQuery);
  return (
    <Loaded from={query}>
      {({ issuers }) => <IssuerPage others={issuers.length} waiting={0} back={back} />}
    </Loaded>
  );
}

export function OneIssuer() {
  const { id } = getRouteApi("/studio/settings/invoices/$id").useParams();
  const back = useBackToInvoices();
  return (
    <Issuing id={id}>
      {(issuer, { others, waiting }) => (
        <IssuerOverview key={id} issuer={issuer} others={others} waiting={waiting} back={back} />
      )}
    </Issuing>
  );
}

export function EditIssuer() {
  const { id } = getRouteApi("/studio/settings/invoices/$id/edit").useParams();
  const back = useBackToInvoices();
  return (
    <Issuing id={id}>
      {(issuer, { others, waiting }) =>
        hidesAmounts(issuer.collects) ? (
          <IssuerOverview key={id} issuer={issuer} others={others} waiting={waiting} back={back} />
        ) : (
          <IssuerPage
            key={id}
            issuer={issuer}
            others={others}
            waiting={0}
            back={{
              label: issuer.legalName,
              link: <Link to="/settings/invoices/$id" params={{ id }} />,
            }}
          />
        )
      }
    </Issuing>
  );
}

interface IssuingProps {
  id: string;
  children: (
    issuer: Issuer,
    among: { readonly others: number; readonly waiting: number },
  ) => ReactNode;
}

/** The page of a business that issues invoices now, or what it was if it issues no more. */
function Issuing({ id, children }: IssuingProps) {
  const query = useIssuers();
  return (
    <Loaded from={query}>
      {({ issuers, waiting }) => {
        const issuer = issuers.find((one) => one.id === id);
        return issuer ? (
          children(issuer, { others: issuers.length - 1, waiting })
        ) : (
          <Former id={id} />
        );
      }}
    </Loaded>
  );
}

function Former({ id }: { id: string }) {
  const back = useBackToInvoices();
  const query = useQuery(ask("invoices.issuer_history", { id }));
  return (
    <Loaded from={query}>
      {(versions) => {
        const last = versions.at(-1);
        return last ? <FormerIssuer issuer={last} back={back} /> : <NotFound />;
      }}
    </Loaded>
  );
}
