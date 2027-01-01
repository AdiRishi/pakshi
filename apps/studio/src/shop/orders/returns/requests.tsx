import { nameOfThing } from "@repo/definition/values";
import {
  Button,
  FormDialog,
  LongTextField,
  RadioField,
  Section,
  SelectField,
  useForm,
} from "@repo/ui";
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { useWords } from "../../../i18n/words.ts";
import { useMoney } from "../../../money/names.ts";
import type { Order } from "../../data.ts";
import { type Chosen, chosenOf, Counts } from "../counts.tsx";
import { useOrderCall } from "../use-order-call.ts";
import { nameOf } from "../use-queue.ts";
import { words as orderWords } from "../words.ts";
import { words } from "./words.ts";

type Choices = NonNullable<Order["returnRequests"]>;
type Offer = Choices["offers"][number];
type Request = Choices["requests"][number];
type Selection = { counts: Chosen; reason: string | null; shipping: string | null };

export function NewRequest({
  order,
  choices,
  offer,
}: {
  order: Order;
  choices: Choices;
  offer: Offer;
}) {
  const [open, setOpen] = useState(false);
  const text = useWords(words);
  return (
    <>
      <Button
        label={`${text.newRequest} · ${text.parcel(offer.parcel)}`}
        onAction={() => setOpen(true)}
      />
      {open && (
        <RequestDialog order={order} choices={choices} offer={offer} close={() => setOpen(false)} />
      )}
    </>
  );
}

function RequestDialog({
  order,
  choices,
  offer,
  close,
}: {
  order: Order;
  choices: Choices;
  offer: Offer;
  close: () => void;
}) {
  const text = useWords(words);
  const labels = useWords(orderWords);
  const money = useMoney();
  const call = useOrderCall();
  const [once] = useState(() => crypto.randomUUID());
  const mostOf = ({ id }: Order["lines"][number]) =>
    offer.things.find((item) => item.line === id)?.quantity ?? 0;
  const lines = order.lines.filter((line) => mostOf(line) > 0);
  const form = useForm<Selection>({
    saved: { counts: {}, reason: null, shipping: null },
    required: ["reason", "shipping"],
    check: ({ counts }) => ({
      counts: chosenOf(lines, counts).length ? undefined : labels.nothing,
    }),
    save: async ({ counts, reason, shipping }) => {
      const method = choices.shipping.find((item) => item.name === shipping);
      if (!reason || !method) return { problem: text.changed };
      await call("orders.request_return", {
        id: order.id,
        once,
        parcel: offer.parcel,
        things: chosenOf(lines, counts),
        reason,
        shipping: method.name,
        deduction: method.deduction.$money[0],
      });
      close();
    },
  });
  return (
    <FormDialog
      isOpen
      onOpenChange={(open) => {
        if (!open) close();
      }}
      form={form}
      title={text.newRequest}
      description={choices.automatic ? text.automatic : text.manual}
      submit={text.newRequest}
    >
      <Counts
        lines={lines}
        mostOf={mostOf}
        counts={form.values.counts}
        onChange={(counts) => form.change("counts", counts)}
        error={form.field("counts").error}
      />
      <SelectField
        label={text.reason}
        choices={choices.reasons.map((value) => ({ value, label: value }))}
        {...form.field("reason")}
      />
      <RadioField
        label={text.shipping}
        choices={choices.shipping.map(({ name, deduction }) => ({
          value: name,
          label: name,
          hint: text.deduction(money(deduction)),
        }))}
        {...form.field("shipping")}
      />
    </FormDialog>
  );
}

function Decision({ order, request }: { order: Order; request: Request }) {
  const text = useWords(words);
  const call = useOrderCall();
  const [decision, setDecision] = useState<"approved" | "declined" | "closed">();
  const form = useForm({
    saved: { message: "" },
    required: ["message"],
    save: async ({ message }) => {
      if (decision)
        await call("orders.decide_return", {
          id: order.id,
          request: request.id,
          decision,
          message: message.trim(),
        });
      setDecision(undefined);
    },
  });
  const approving = decision === "approved";
  const isPending = request.state === "pending";
  const titles = {
    approved: text.approveRequest,
    declined: text.declineRequest,
    closed: text.closeRequest,
  };
  return (
    <div className="flex flex-wrap gap-2">
      {isPending && order.status !== "cancelled" && (
        <Button
          label={text.approveRequest}
          onAction={() => {
            form.change("message", request.message ?? "");
            setDecision("approved");
          }}
        />
      )}
      <Button
        label={isPending ? titles.declined : titles.closed}
        onAction={() => {
          form.change("message", "");
          setDecision(isPending ? "declined" : "closed");
        }}
      />
      {decision && (
        <FormDialog
          isOpen
          onOpenChange={(open) => {
            if (!open) setDecision(undefined);
          }}
          form={form}
          title={titles[decision]}
          description={decision === "closed" ? text.closeHelp : text.replyHelp}
          submit={text.reply}
        >
          <LongTextField
            label={
              approving
                ? text.instructions
                : decision === "closed"
                  ? text.closing
                  : text.explanation
            }
            maxLength={2000}
            {...form.field("message")}
          />
        </FormDialog>
      )}
    </div>
  );
}

export function Requests({ order }: { order: Order }) {
  const text = useWords(words);
  const money = useMoney();
  return order.returnRequests?.requests.map((request) => {
    const ended = request.state === "declined";
    const received = request.things.some((item) => item.received > 0);
    return (
      <Section
        key={request.id}
        title={`${ended && received ? text.closed : text.requestState[request.state]} · ${text.parcel(request.parcel)}`}
        description={`${request.reason} · ${request.shipping}`}
      >
        <ul className="divide-border divide-y">
          {request.things.map((item) => (
            <li key={item.line} className="flex flex-wrap justify-between gap-2 py-2">
              <strong>
                {item.quantity} × {nameOfThing(item)}
              </strong>
              {(!ended || item.received > 0) && (
                <span>{text.progress(item.received, item.damaged, item.outstanding)}</span>
              )}
            </li>
          ))}
        </ul>
        {order.status !== "cancelled" && (!ended || received) && (
          <p>{text.deduction(money(request.deduction))}</p>
        )}
        {request.state !== "pending" && request.message && (
          <p className="wrap-anywhere whitespace-pre-line">{request.message}</p>
        )}
        {request.state === "approved" && (
          <Button
            label={text.inspect}
            link={
              <Link
                to="/orders/$order/returns"
                params={{ order: nameOf(order) }}
                search={{ step: "buyer", request: request.id }}
              />
            }
          />
        )}
        {(request.state === "pending" || request.state === "approved") && (
          <Decision order={order} request={request} />
        )}
      </Section>
    );
  });
}
