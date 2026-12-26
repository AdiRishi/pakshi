import {
  DataTable,
  Mark,
  openView,
  Page,
  Printout,
  Sheet,
  toast,
  useCursorPages,
  useFormat,
  type Column,
  type ListView,
  type SavedView,
} from "@repo/ui";
import { Printer, Send } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { deliveries, methods, stateNames, stateTones, type Order } from "../data/orders.ts";
import {
  changeOrders,
  countStates,
  findBuyers,
  idsOf,
  listOrders,
  readOrder,
} from "../data/server.ts";
import { PageLink } from "../link.tsx";

const builtIn = (): SavedView[] => [
  {
    id: "toSend",
    name: "To send",
    empty: { title: "Everything is sent", text: "New orders come here as soon as they are paid." },
    count: countStates()["toSend"],
    view: { filters: { state: { choices: ["toSend"] } } },
  },
  {
    id: "toCollect",
    name: "To collect",
    count: countStates()["toCollect"],
    view: { filters: { state: { choices: ["toCollect"] } } },
  },
  { id: "all", name: "All", view: {} },
];

type Answer = Awaited<ReturnType<typeof listOrders>>;

export function OrdersPage() {
  const { money, moment } = useFormat();
  const [own, setOwn] = useState<SavedView[]>([]);
  const views = [...builtIn(), ...own];
  const [view, setView] = useState<ListView>(() => openView({ id: "all", name: "All", view: {} }));
  const { cursor, pages } = useCursorPages(view);
  const [answer, setAnswer] = useState<Answer & { readonly of: object }>();
  const [printed, setPrinted] = useState<readonly string[]>([]);

  const question = useMemo(() => ({ view, cursor }), [view, cursor]);
  // Answers can come in another order than their questions, and only the newest one counts.
  const newest = useRef(question);
  const read = useCallback(async () => {
    newest.current = question;
    const next = await listOrders(question.view, question.cursor);
    if (newest.current === question) setAnswer({ ...next, of: question });
  }, [question]);
  useEffect(() => {
    read().catch(reportError);
  }, [read]);

  const columns: Column<Order>[] = [
    {
      name: "state",
      label: "State",
      cell: ({ state }) => <Mark tone={stateTones[state]}>{stateNames[state]}</Mark>,
    },
    {
      name: "things",
      label: "Items",
      isText: true,
      onPhone: "hidden",
      cell: ({ lines }) =>
        lines.map(({ name, count }) => (count > 1 ? `${name} × ${count}` : name)).join("; "),
    },
    { name: "delivery", label: "Delivery", cell: ({ delivery }) => delivery },
    { name: "method", label: "Paid with", isExtra: true, cell: ({ method }) => method },
    { name: "city", label: "Town", isExtra: true, cell: ({ city }) => city },
    {
      name: "paidAt",
      label: "Paid",
      isSortable: true,
      cell: ({ paidAt }) => moment(paidAt),
    },
    {
      name: "total",
      label: "Total",
      isNumber: true,
      isSortable: true,
      onPhone: "beside",
      cell: ({ total }) => money(total, "INR"),
    },
  ];

  return (
    <Page title="Orders" actions={[{ label: "New order", onAction: () => {} }]}>
      <DataTable
        label="Orders"
        rows={answer?.rows}
        total={answer?.total}
        isLoading={answer?.of !== question}
        title={{
          name: "number",
          label: "Order",
          isSortable: true,
          textOf: ({ number, buyer }) => `${number} ${buyer}`,
          linkTo: ({ id }) => <PageLink to={`/orders/${id}`} />,
        }}
        columns={columns}
        search="Search by number, name or email"
        filters={[
          {
            name: "state",
            label: "State",
            kind: "choice",
            choices: Object.entries(stateNames).map(([value, label]) => ({ value, label })),
          },
          {
            name: "delivery",
            label: "Delivery",
            kind: "choice",
            choices: deliveries.map((value) => ({ value, label: value })),
          },
          { name: "buyer", label: "Buyer", kind: "pick", search: findBuyers },
          {
            name: "method",
            label: "Paid with",
            kind: "choice",
            choices: methods.map((value) => ({ value, label: value })),
          },
          {
            name: "paidAt",
            label: "Paid between",
            kind: "days",
            presets: [
              { label: "Last 7 days", days: ["2026-12-20", "2026-12-26"] },
              { label: "This month", days: ["2026-12-01", "2026-12-31"] },
            ],
          },
          { name: "total", label: "Total", kind: "amount", currency: "INR" },
        ]}
        view={view}
        onView={setView}
        views={views}
        onSaveView={(name, kept) => {
          const saved = { id: crypto.randomUUID(), name, view: kept, canChange: true };
          setOwn([...own, saved]);
          return Promise.resolve(saved);
        }}
        onReplaceView={(id, kept) => {
          setOwn(own.map((one) => (one.id === id ? { ...one, view: kept } : one)));
          return Promise.resolve();
        }}
        onDeleteView={(id) => {
          setOwn(own.filter((one) => one.id !== id));
          return Promise.resolve();
        }}
        pages={pages(answer?.next)}
        actionsOf={(order) => [
          [
            {
              label: "Print slip",
              icon: <Printer aria-hidden />,
              onAction: () => setPrinted([order.id]),
            },
          ],
        ]}
        bulkActions={({ selection, count, clear }) => [
          {
            label: "Print slips",
            icon: <Printer aria-hidden />,
            onAction: () => setPrinted(idsOf(selection, view)),
          },
          {
            label: "Mark as sent",
            icon: <Send aria-hidden />,
            onAction: async () => {
              await changeOrders(idsOf(selection, view), (order) => ({ ...order, state: "sent" }));
              clear();
              await read();
              toast.success(`${count} orders marked as sent`);
            },
            asks: {
              kind: "send",
              question: count === 1 ? "Mark this order as sent?" : `Mark ${count} orders as sent?`,
              consequence:
                count === 1
                  ? "The buyer gets an email that says so."
                  : `Each of the ${count} buyers gets an email that says so.`,
              confirm: count === 1 ? "Send the email" : `Send ${count} emails`,
            },
          },
        ]}
        empty={{
          title: "No orders yet",
          text: "Orders come here as soon as somebody pays.",
        }}
      />
      {printed.length > 0 && (
        <Printout onDone={() => setPrinted([])}>
          {printed.map((id) => {
            const order = readOrder(id);
            return (
              order && (
                <Sheet
                  key={id}
                  title={`Order ${order.number}`}
                  sender="Rangrez, 14 Civil Lines, Jaipur"
                >
                  <p>{order.buyer}</p>
                  <p>{order.city}</p>
                  <ul className="mt-6">
                    {order.lines.map(({ name, count }, at) => (
                      <li
                        key={at}
                        className="border-border border-b py-2"
                      >{`${count} × ${name}`}</li>
                    ))}
                  </ul>
                </Sheet>
              )
            );
          })}
        </Printout>
      )}
    </Page>
  );
}
