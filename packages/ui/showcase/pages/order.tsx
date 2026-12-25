import { momentText, moneyText } from "@repo/definition/values";
import {
  AddressField,
  CopyButton,
  Facts,
  FormDialog,
  LongTextField,
  Mark,
  missingInAddress,
  MoneyField,
  NextStep,
  Notice,
  Page,
  Section,
  SelectField,
  Timeline,
  TextLink,
  toast,
  useForm,
  useUi,
} from "@repo/ui";
import { Printer } from "lucide-react";
import { useState } from "react";

import { now, stateNames, stateTones, type Order } from "../data/orders.ts";
import { changeOrders, readOrder, wait } from "../data/server.ts";
import { MailLink, PageLink } from "../link.tsx";

export function OrderPage({ id }: { id: string }) {
  const [order, setOrder] = useState(() => readOrder(id));
  if (!order) return <Page title="This order isn't here">{null}</Page>;
  return <Shown order={order} onChange={() => setOrder(readOrder(id))} />;
}

function Shown({ order, onChange }: { order: Order; onChange: () => void }) {
  const { language, timeZone } = useUi();
  const [open, setOpen] = useState<"refund" | "address" | null>(null);
  const money = (amount: number) => moneyText(amount, "INR", language);
  const change = async (update: (order: Order) => Order) => {
    await changeOrders([order.id], update);
    onChange();
  };
  const linkTo = (id: number) => <PageLink to={`/orders/${id}`} />;
  return (
    <Page
      title={`Order ${order.number}`}
      back={{ label: "Orders", link: <PageLink to="/orders" /> }}
      state={<Mark tone={stateTones[order.state]}>{stateNames[order.state]}</Mark>}
      facts={`${order.buyer}, ${money(order.total)}, ${momentText(order.paidAt, { locale: language, timeZone })}`}
      beside={{
        previous:
          Number(order.id) < 1240
            ? { label: "Newer order", link: linkTo(Number(order.id) + 1) }
            : undefined,
        next:
          Number(order.id) > 1001
            ? { label: "Older order", link: linkTo(Number(order.id) - 1) }
            : undefined,
      }}
      actions={[{ label: "Print slip", icon: <Printer aria-hidden />, onAction: () => print() }]}
      more={[
        [
          { label: "Change address…", onAction: () => setOpen("address") },
          {
            label: "Refund…",
            isDisabled: order.refunded >= order.total,
            onAction: () => setOpen("refund"),
          },
        ],
        [
          {
            label: "Cancel order…",
            isDisabled: order.state !== "toSend",
            onAction: () => change((one) => ({ ...one, state: "cancelled", refunded: one.total })),
            asks: {
              kind: "refund",
              question: `Cancel ${order.number}?`,
              consequence: `${order.buyer} gets ${money(order.total)} back, and everything goes back into stock.`,
              confirm: "Refund and cancel",
            },
          },
        ],
      ]}
      aside={
        <>
          <Section title="Deliver to">
            <address className="not-italic">
              {order.buyer}
              <br />
              14 Civil Lines
              <br />
              {order.city}
            </address>
            <div className="flex items-center justify-between gap-2">
              <span className="min-w-0 truncate">
                <TextLink link={<MailLink to={order.email} />}>{order.email}</TextLink>
              </span>
              <CopyButton text={order.email} label="Copy the email address" />
            </div>
          </Section>
          <Section title="Payment">
            <Facts
              items={[
                ["Paid with", order.method],
                ["Total", money(order.total)],
                ["Refunded", order.refunded ? money(order.refunded) : null],
              ]}
            />
          </Section>
        </>
      }
    >
      {order.state === "toSend" && (
        <NextStep
          title="Pack it and send it"
          action={{
            label: "Mark as sent",
            onAction: async () => {
              await change((one) => ({
                ...one,
                state: "sent",
                history: [
                  ...one.history,
                  { id: "sent", at: now, title: "You sent it", tone: "good" },
                ],
              }));
              toast.success(`${order.number} is sent`);
            },
            asks: {
              kind: "send",
              question: `Mark ${order.number} as sent?`,
              consequence: `${order.buyer} gets an email that says so.`,
              confirm: "Send the email",
            },
          }}
        >
          {`${order.delivery} delivery. It should leave by Monday.`}
        </NextStep>
      )}
      {order.state === "cancelled" && (
        <Notice title="This order is cancelled">Everything in it is back in stock.</Notice>
      )}
      <Section title="Items">
        <table className="[&_tr]:border-border w-full [&_:is(td,th)]:py-2 [&_:is(td,th)]:font-normal [&_:is(td,th):not(:first-child)]:text-end [&_tr]:border-b">
          <thead className="text-muted-foreground text-start">
            <tr>
              <th scope="col" className="text-start">
                Item
              </th>
              <th scope="col">Quantity</th>
              <th scope="col">Total</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {order.lines.map(({ name, price, count }, at) => (
              <tr key={at}>
                <td>{name}</td>
                <td>{count}</td>
                <td>{money(price * count)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>
      <Section title="What happened">
        <Timeline label="What happened" items={order.history} />
      </Section>
      <Refund
        order={order}
        isOpen={open === "refund"}
        onOpenChange={(isOpen) => setOpen(isOpen ? "refund" : null)}
        onRefund={(amount) =>
          change((one) => ({
            ...one,
            refunded: one.refunded + amount,
            history: [
              ...one.history,
              { id: `refund-${one.refunded}`, at: now, title: `You refunded ${money(amount)}` },
            ],
          }))
        }
      />
      <Delivery
        isOpen={open === "address"}
        onOpenChange={(isOpen) => setOpen(isOpen ? "address" : null)}
        order={order}
      />
    </Page>
  );
}

interface PopupProps {
  order: Order;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
}

const reasons = ["Changed their mind", "Damaged", "Never arrived", "Something else"];

function Refund({
  order,
  onRefund,
  ...popup
}: PopupProps & { onRefund: (amount: number) => Promise<void> }) {
  const { language } = useUi();
  const most = order.total - order.refunded;
  const form = useForm<{ amount: number | null; reason: string | null; note: string }>({
    saved: { amount: most, reason: null, note: "" },
    required: ["amount", "reason"],
    save: async ({ amount }) => {
      if (amount) await onRefund(amount);
    },
  });
  const amount = moneyText(form.values.amount ?? 0, "INR", language);
  return (
    <FormDialog
      {...popup}
      form={form}
      title={`Refund ${order.number}`}
      submit={`Refund ${amount}`}
      done={`${amount} goes back to ${order.buyer}`}
      needsPerson={{
        kind: "refund",
        consequence: `${order.buyer} gets ${amount} back in three to five days. You can't undo it.`,
      }}
    >
      <MoneyField
        label="Amount"
        currency="INR"
        max={most}
        hint={`At most ${moneyText(most, "INR", language)}.`}
        {...form.field("amount")}
      />
      <SelectField
        label="Reason"
        choices={reasons.map((reason) => ({ value: reason, label: reason }))}
        {...form.field("reason")}
      />
      <LongTextField label="Note for your team" maxLength={200} {...form.field("note")} />
    </FormDialog>
  );
}

function Delivery({ order, ...popup }: PopupProps) {
  const form = useForm({
    saved: {
      address: {
        country: "IN",
        line1: "14 Civil Lines",
        line2: "",
        city: order.city,
        region: "Rajasthan",
        postcode: "302006",
      },
    },
    check: ({ address }) =>
      Object.fromEntries(
        missingInAddress(address).map((part) => [`address.${part}`, "This is needed."]),
      ),
    save: () => wait(400),
  });
  return (
    <FormDialog
      {...popup}
      isBeside
      form={form}
      title="Change address"
      submit="Save address"
      done="Address changed"
    >
      <AddressField
        label="Deliver to"
        {...form.field("address")}
        isRequired
        mistakeAt={(part) => form.mistakeAt(`address.${part}`)}
      />
    </FormDialog>
  );
}
