import { LinkList, Loaded, Mark, Page } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";

import { useWords } from "../../i18n/words.ts";
import { NotFound } from "../../shell/not-found.tsx";
import { useBackToSettings } from "../back.tsx";
import { ConfirmNumbers } from "./confirm-numbers.tsx";
import { issuersQuery } from "./data.ts";
import { IssuerPage } from "./issuer-page.tsx";
import { words } from "./words.ts";

/** Who issues invoices. Mostly it is one business, and then its form is the page. */
export function InvoiceSettings() {
  const text = useWords(words);
  const back = useBackToSettings();
  const query = useQuery({
    ...issuersQuery,
    // They are issued one after the other as soon as there is somebody.
    refetchInterval: ({ state: { data } }) => (data?.waiting && data.issuers.length ? 1500 : false),
  });
  const [only, ...others] = query.data?.issuers ?? [];
  if (query.data?.toConfirm.length)
    return <ConfirmNumbers issuers={query.data.toConfirm} back={back} />;
  if (query.data && !others.length)
    return (
      <IssuerPage
        key={only?.id}
        issuer={only}
        others={0}
        waiting={query.data.waiting}
        back={back}
      />
    );
  return (
    <Page
      title={text.title}
      back={back}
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
              rows={issuers.map(({ id, legalName, next, isMain }) => ({
                id,
                label: legalName,
                link: <Link to="/settings/invoices/$id" params={{ id }} />,
                detail: text.next(next.invoice.number),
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
  const query = useQuery(issuersQuery);
  return (
    <Loaded from={query}>
      {({ issuers }) => {
        const issuer = issuers.find((one) => one.id === id);
        return issuer ? (
          <IssuerPage
            key={id}
            issuer={issuer}
            others={issuers.length - 1}
            waiting={0}
            back={back}
          />
        ) : (
          <NotFound />
        );
      }}
    </Loaded>
  );
}
