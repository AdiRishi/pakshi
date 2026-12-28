import type { Clock } from "@repo/definition/values";
import {
  DataTable,
  Mark,
  Page,
  useFormat,
  type Column,
  type Filter,
  type ListView,
  type SavedView,
} from "@repo/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { Download } from "lucide-react";

import { useWords } from "../i18n/words.ts";
import { daysIn, toAddress, toView, withKnownColumns } from "../lists/address.ts";
import { usePeriods } from "../lists/filters.ts";
import { useKeepWay, useListPages } from "../lists/way.ts";
import { MoneyTabs } from "../money/tabs.tsx";
import { useClock } from "../shell/site.ts";
import { downloadInvoices, invoicesQuery, type Listed, type Narrowed } from "./data.ts";
import { wayName } from "./way.ts";
import { words } from "./words.ts";

const route = getRouteApi("/studio/payments/invoices");
const pageSize = 50;

interface List extends SavedView {
  readonly kind: Narrowed["kind"];
}

/** Only the server knows when it begins. */
const taxYear = "tax_year";

/** What the list asks, from a view that can come out of an old address. */
function asksFor({ search, filters }: ListView, list: List | undefined, clock: Clock): Narrowed {
  const { day, issuer } = filters;
  return {
    search: search.trim() || null,
    kind: list?.kind ?? null,
    issuer: (issuer && "choices" in issuer && issuer.choices[0]) || null,
    days: day && "period" in day && day.period === taxYear ? taxYear : daysIn(day, clock),
  };
}

/** Every invoice and credit note, the newest first. Nobody writes one here. */
export function InvoicesPage() {
  const text = useWords(words);
  const { day, money } = useFormat();
  const { past } = usePeriods();
  const navigate = useNavigate();
  const search = route.useSearch();
  const lists: readonly List[] = [
    { id: "all", name: text.all, view: {}, kind: null },
    { id: "invoices", name: text.onlyInvoices, view: {}, kind: "invoice" },
    {
      id: "credit",
      name: text.creditNotes,
      view: {},
      kind: "credit_note",
      empty: { title: text.noCreditNotes, text: text.noCreditNotesWhy },
    },
  ];
  const view = toView(search, "all");
  const asked = asksFor(
    view,
    lists.find(({ id }) => id === view.id),
    useClock(),
  );
  const { cursor, pages, chosenIn, position } = useListPages(wayName, view, asked);
  const query = useQuery({
    ...invoicesQuery({ ...asked, limit: pageSize, cursor, total: true }),
    placeholderData: keepPreviousData,
  });
  const { data } = query;
  const issuers = data?.issuers ?? [];

  const signed = ({ kind }: Listed, { $money }: Listed["gross"]) => {
    if ($money === null) return null;
    const [amount, currency] = $money;
    return money(kind === "credit_note" ? -amount : amount, currency);
  };
  const columns: Column<Listed>[] = [
    { name: "buyer", label: text.buyer, cell: ({ buyer }) => buyer || text.nobodyNamed },
    { name: "day", label: text.day, cell: ({ issuedOn }) => day(issuedOn) },
    {
      name: "kind",
      label: text.kind,
      onPhone: "hidden",
      cell: ({ kind }) => (kind === "invoice" ? text.invoice : text.creditNote),
    },
    {
      name: "late",
      label: text.late,
      isExtra: true,
      onPhone: "hidden",
      cell: ({ isLate }) => isLate && <Mark tone="neutral">{text.late}</Mark>,
    },
    {
      name: "issuer",
      label: text.issuer,
      onPhone: "hidden",
      isExtra: issuers.length < 2,
      cell: ({ issuer }) => issuer,
    },
    {
      name: "net",
      label: text.net,
      isNumber: true,
      onPhone: "hidden",
      cell: (row) => signed(row, row.net),
    },
    {
      name: "gross",
      label: text.gross,
      isNumber: true,
      onPhone: "beside",
      cell: (row) => signed(row, row.gross),
    },
  ];
  const filters: readonly Filter[] = [
    {
      name: "day",
      label: text.day,
      kind: "days",
      presets: [...past, { label: text.thisTaxYear, value: taxYear }],
    },
    ...(issuers.length > 1
      ? [
          {
            name: "issuer",
            label: text.issuer,
            kind: "choice",
            takesOne: true,
            choices: issuers.map(({ id, name }) => ({ value: id, label: name })),
          } as const,
        ]
      : []),
  ];

  const address = withKnownColumns(search, columns);
  useKeepWay(
    position,
    address,
    query.isPlaceholderData ? undefined : data?.items.map(({ id }) => id),
  );

  return (
    <Page title={text.title} tabs={<MoneyTabs />}>
      <DataTable
        label={text.title}
        rows={data?.items}
        total={data?.total ?? undefined}
        title={{
          name: "number",
          label: text.number,
          textOf: ({ number }) => number,
          linkTo: ({ id }) => <Link to="/payments/invoices/$id" params={{ id }} />,
        }}
        columns={columns}
        filters={filters}
        search={text.search}
        chosenIn={chosenIn}
        view={toView(address, "all")}
        onView={(next) => {
          navigate({
            to: "/payments/invoices",
            search: toAddress(next),
            replace: true,
            resetScroll: false,
          }).catch(reportError);
        }}
        views={lists}
        pages={pages(data?.nextCursor)}
        isLoading={query.isPlaceholderData}
        error={query.error}
        onRetry={async () => {
          await query.refetch();
        }}
        bulkActions={({ selection }) => [
          {
            label: text.downloadZip,
            icon: <Download aria-hidden />,
            onAction: async () => {
              if (selection.kind === "matching") {
                await downloadInvoices({ ...asked, except: selection.except });
                return;
              }
              const [first, ...others] = selection.ids;
              if (first !== undefined) await downloadInvoices({ ids: [first, ...others] });
            },
          },
        ]}
        empty={{ title: text.none, text: text.noneWhy }}
      />
    </Page>
  );
}
