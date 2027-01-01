import type { Clock } from "@repo/definition/time";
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
import { useSigned } from "./amount.ts";
import {
  downloadInvoices,
  invoicesQuery,
  looksAgainAfter,
  standingOf,
  type Listed,
  type Narrowed,
} from "./data.ts";
import { StandingMark } from "./standing.tsx";
import { wayName } from "./way.ts";
import { words } from "./words.ts";

const route = getRouteApi("/studio/payments/invoices");
const pageSize = 50;

interface List extends SavedView {
  readonly kind: Narrowed["kind"];
  /** Only those that their buyers can't have yet. */
  readonly isHeld?: true;
}

/** Only the server knows when it begins. */
const taxYear = "tax_year";

/** What the list asks, from a view that can come out of an old address. */
function asksFor(
  { search, filters }: ListView,
  list: List | undefined,
  clock: Required<Clock>,
): Narrowed {
  const { day, issuer, status } = filters;
  const chosen = (filter: typeof issuer) =>
    (filter && "choices" in filter && filter.choices[0]) || null;
  const wanted = list?.isHeld ? "held" : chosen(status);
  return {
    search: search.trim() || null,
    kind: list?.kind ?? null,
    issuer: chosen(issuer),
    ...(wanted !== null && { isReady: wanted === "ready" }),
    days: day && "period" in day && day.period === taxYear ? taxYear : daysIn(day, clock),
  };
}

/** Every invoice and credit note, the newest first. Nobody writes one here. */
export function InvoicesPage() {
  const text = useWords(words);
  const { day } = useFormat();
  const signed = useSigned();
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
    {
      id: "held",
      name: text.held,
      view: {},
      kind: null,
      isHeld: true,
      empty: { title: text.noneHeld, text: text.noneHeldWhy },
    },
  ];
  const view = toView(search, "all");
  const list = lists.find(({ id }) => id === view.id);
  const asked = asksFor(view, list, useClock());
  const { cursor, pages, chosenIn, position } = useListPages(wayName, view, asked);
  const query = useQuery({
    ...invoicesQuery({ ...asked, limit: pageSize, cursor, total: true }),
    placeholderData: keepPreviousData,
    refetchInterval: ({ state: { data: known } }) => {
      const next = looksAgainAfter(known?.items.map(standingOf) ?? []);
      return Number.isFinite(next) && next;
    },
  });
  const { data } = query;
  const issuers = data?.issuers ?? [];

  const columns: Column<Listed>[] = [
    { name: "buyer", label: text.buyer, cell: ({ buyer }) => buyer || text.nobodyNamed },
    { name: "day", label: text.day, cell: ({ issuedOn }) => day(issuedOn) },
    {
      name: "kind",
      label: text.kind,
      onPhone: "hidden",
      cell: ({ kind, corrects }) => text.relation(kind, corrects[0]),
    },
    {
      name: "status",
      label: text.status,
      cell: (row) => <StandingMark standing={standingOf(row)} />,
    },
    {
      name: "late",
      label: text.late,
      isExtra: true,
      onPhone: "hidden",
      cell: ({ isReady, isLate }) => isReady && isLate && <Mark tone="neutral">{text.late}</Mark>,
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
    ...(list?.isHeld
      ? []
      : [
          {
            name: "status",
            label: text.status,
            kind: "choice",
            takesOne: true,
            choices: [
              { value: "ready", label: text.standing.ready },
              { value: "held", label: text.held },
            ],
          } as const,
        ]),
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
