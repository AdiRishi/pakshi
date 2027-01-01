import { describeThing, nameOfThing } from "@repo/definition/values";
import {
  Button,
  CheckField,
  Facts,
  NumberField,
  PickField,
  RadioField,
  Section,
  SelectField,
  StepForm,
  toast,
  useForm,
  useFormat,
} from "@repo/ui";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { api, type Answer, type Question } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import type { Order } from "../data.ts";
import { words as draftWords } from "../drafts/words.ts";
import { useVariantSearch } from "../use-variant-search.ts";
import { editWords } from "./edit-words.ts";
import { Sum } from "./items.tsx";
import { revisionWords } from "./revision-words.ts";
import { useOrderCall } from "./use-order-call.ts";
import { nameOf } from "./use-queue.ts";
import { words } from "./words.ts";

type Revisions = Answer<"orders.revisions">;
type Proposal = Revisions["proposals"][number];
type Quote = Answer<"orders.review_edit">;
type Reviewed = { input: Question<"orders.review_edit">; quote: Quote };

function Comparison({ quote }: { quote: Quote }) {
  const text = useWords(editWords);
  const revision = useWords(revisionWords);
  const labels = useWords(words);
  const draft = useWords(draftWords);
  const { money } = useFormat();
  const amount = (value: number) => money(value, quote.currency);
  function terms(title: string, details: Quote["before"]) {
    return (
      <div className="grid content-start gap-2">
        <strong>{title}</strong>
        <dl className="grid gap-1">
          {details.items.map((item, index) => (
            <Sum key={index} name={describeThing(item)}>
              {amount(item.value)}
            </Sum>
          ))}
          <Sum name={details.method || labels.delivery}>{amount(details.delivery)}</Sum>
          {details.fee > 0 && <Sum name={draft.fee}>{amount(details.fee)}</Sum>}
          <Sum name={text.discount}>{amount(details.discount)}</Sum>
          {details.tax !== null && <Sum name={labels.tax}>{amount(details.tax)}</Sum>}
          <Sum name={<strong>{labels.total}</strong>}>
            <strong>{amount(details.total)}</strong>
          </Sum>
        </dl>
      </div>
    );
  }
  return (
    <div className="grid gap-4 tabular-nums">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,16rem),1fr))] gap-6">
        {terms(revision.current, quote.before)}
        {terms(text.after, quote.after)}
      </div>
      <Facts
        items={[
          [revision.difference, amount(quote.difference)],
          [revision.due, amount(quote.due)],
          [revision.credit, quote.credit > 0 && amount(quote.credit)],
        ]}
      />
    </div>
  );
}

export function ProposalHistory({ proposals }: { proposals: Revisions["proposals"] }) {
  const text = useWords(editWords);
  const draft = useWords(draftWords);
  const { momentInside } = useFormat();
  if (!proposals.length) return null;
  return (
    <Section title={text.changes}>
      {proposals.map((proposal) => (
        <details key={proposal.proposal} open={proposal.status === "pending"}>
          <summary className="cursor-pointer font-medium">
            {text.status[proposal.status]} · {momentInside(proposal.at)}
          </summary>
          <div className="grid gap-4 py-3">
            <Facts
              items={[
                [text.proposed, proposal.by],
                [
                  text.decided,
                  proposal.decidedAt !== null &&
                    [
                      proposal.buyer ? text.buyer : proposal.decidedBy,
                      momentInside(proposal.decidedAt),
                    ]
                      .filter(Boolean)
                      .join(" · "),
                ],
              ]}
            />
            {proposal.status === "pending" && (
              <strong>{draft.held(momentInside(proposal.until))}</strong>
            )}
            <Comparison quote={proposal} />
          </div>
        </details>
      ))}
    </Section>
  );
}

type Decision = { pending: Proposal } | { review: Reviewed };
function Decide({ order, decision }: { order: Order; decision: Decision }) {
  const text = useWords(editWords);
  const revision = useWords(revisionWords);
  const draft = useWords(draftWords);
  const call = useOrderCall();
  const navigate = useNavigate();
  const quote = "pending" in decision ? decision.pending : decision.review.quote;
  const { momentInside } = useFormat();
  const form = useForm<{
    choice: "confirm" | "send" | "withdraw";
    approved: boolean;
    minutes: number | null;
  }>({
    saved: {
      choice: "pending" in decision || !order.buyer.email ? "confirm" : "send",
      approved: false,
      minutes: 60,
    },
    check: ({ choice, approved, minutes }) => ({
      approved: choice === "confirm" && !approved ? revision.required : undefined,
      minutes:
        choice === "send" &&
        (!minutes || !Number.isInteger(minutes) || minutes < 1 || minutes > 10080)
          ? text.duration
          : undefined,
    }),
    save: async ({ choice, minutes }) => {
      const confirm = { kind: "confirm", buyerApproved: true } as const;
      const result =
        "pending" in decision
          ? await call("orders.decide_edit", {
              id: order.id,
              proposal: decision.pending.proposal,
              action: choice === "withdraw" ? { kind: "withdraw" } : confirm,
            })
          : await call("orders.submit_edit", {
              ...decision.review.input,
              reviewed: quote.reviewed,
              action: choice === "send" ? { kind: "send", minutes: minutes! } : confirm,
            });
      toast.success(result.status === "pending" ? text.sent : text.status[result.status]);
      await navigate({ to: "/orders/$order", params: { order: nameOf(order) }, replace: true });
    },
  });
  const { choice } = form.values;
  const consequence =
    choice === "withdraw"
      ? text.release
      : choice === "send"
        ? text.message(order.buyer.email)
        : order.buyer.email
          ? revision.summary(order.buyer.email)
          : revision.noEmail;
  return (
    <Section title={revision.confirm}>
      {"pending" in decision && <strong>{draft.held(momentInside(decision.pending.until))}</strong>}
      <Comparison quote={quote} />
      {quote.due > 0 && quote.difference !== 0 && (
        <p>{order.payBy === "cash" ? revision.cash : revision.balance}</p>
      )}
      {quote.credit > 0 && <p>{revision.excess}</p>}
      <StepForm
        form={form}
        submit={text[choice]}
        needsPerson={{ kind: choice === "withdraw" ? "stop" : "send", consequence }}
      >
        <RadioField
          label={text.choose}
          {...form.field("choice")}
          onChange={(value) => {
            if (value) form.change("choice", value);
          }}
          choices={[
            ...("pending" in decision
              ? [{ value: "withdraw" as const, label: text.withdraw }]
              : order.buyer.email
                ? [{ value: "send" as const, label: text.send }]
                : []),
            { value: "confirm", label: text.confirm },
          ]}
        />
        {choice === "send" && (
          <NumberField
            label={text.minutes}
            min={1}
            max={10080}
            hint={text.duration}
            {...form.field("minutes")}
          />
        )}
        {choice === "confirm" && <CheckField label={text.agreement} {...form.field("approved")} />}
        <p className="wrap-anywhere">{consequence}</p>
      </StepForm>
    </Section>
  );
}

type Change = { line: string; variant: string; quantity: number | null };
type Addition = { variant: string; label: string; quantity: number | null };

export function EditItems({ order, revisions }: { order: Order; revisions: Revisions }) {
  const text = useWords(editWords);
  const draft = useWords(draftWords);
  const [review, setReview] = useState<Reviewed>();
  const search = useVariantSearch(revisions.market, revisions.language);
  const lines = order.lines.filter((line) => revisions.outstanding.includes(line.id));
  const form = useForm<{ items: Change[]; additions: Addition[] }>({
    saved: {
      items: lines.map(({ id, variant, quantity }) => ({ line: id, variant, quantity })),
      additions: [],
    },
    check: ({ items, additions }) => ({
      items: items.some((item) => item.quantity === null) ? draft.quantities : undefined,
      additions: additions.some((item) => !item.quantity)
        ? draft.quantities
        : !additions.length &&
            items.every(
              (item, i) =>
                item.variant === lines[i]?.variant && item.quantity === lines[i]?.quantity,
            )
          ? text.change
          : undefined,
    }),
    save: async ({ items, additions }) => {
      const input = {
        id: order.id,
        revision: revisions.revision,
        changes: items.flatMap(({ line, variant, quantity }, i) =>
          variant === lines[i]?.variant && quantity === lines[i]?.quantity
            ? []
            : [{ line, variant, quantity: quantity! }],
        ),
        additions: additions.map(({ variant, quantity }) => ({ variant, quantity: quantity! })),
      };
      setReview({ input, quote: await api.call("orders.review_edit", input) });
    },
  });
  const pending = revisions.proposals.find((one) => one.status === "pending");
  if (pending) return <Decide key={pending.proposal} order={order} decision={{ pending }} />;
  if (review)
    return (
      <>
        <div>
          <Button label={text.back} onAction={() => setReview(undefined)} />
        </div>
        <Decide order={order} decision={{ review }} />
      </>
    );
  const { items, additions } = form.values;
  return (
    <Section title={text.edit} description={text.help}>
      <StepForm form={form} submit={text.review}>
        {items.map((item, index) => {
          const original = lines[index]!;
          const variants = revisions.editable.find((one) => one.line === item.line)?.variants ?? [];
          const change = (next: Partial<Change>) =>
            form.change("items", items.with(index, { ...item, ...next }));
          const name = nameOfThing(original);
          const selected = variants.find((one) => one.variant === item.variant);
          const choice = selected
            ? nameOfThing({ title: original.title, options: selected.options })
            : name;
          return (
            <div key={item.line} className="grid gap-2 py-2 @lg:grid-cols-[1fr_9rem]">
              {variants.length ? (
                <SelectField
                  label={name}
                  choices={[original, ...variants].map(({ variant, options }) => ({
                    value: variant,
                    label: nameOfThing({ title: original.title, options }),
                  }))}
                  value={item.variant}
                  onChange={(variant) => {
                    if (variant) change({ variant });
                  }}
                />
              ) : (
                <strong>{name}</strong>
              )}
              <NumberField
                hasSteps
                label={draft.quantity(choice)}
                min={0}
                max={10000}
                error={item.quantity === null ? form.field("items").error : undefined}
                value={item.quantity}
                onChange={(quantity) => change({ quantity })}
              />
            </div>
          );
        })}
        {additions.map((item, index) => (
          <div key={item.variant} className="flex flex-wrap items-center gap-3 py-2">
            <NumberField
              label={draft.quantity(item.label)}
              hasSteps
              min={1}
              max={10000}
              value={item.quantity}
              onChange={(quantity) =>
                form.change("additions", additions.with(index, { ...item, quantity }))
              }
            />
            <Button
              label={draft.remove}
              about={item.label}
              onAction={() =>
                form.change(
                  "additions",
                  additions.filter((line) => line !== item),
                )
              }
            />
          </div>
        ))}
        <PickField
          label={draft.add}
          placeholder={draft.find}
          search={search}
          value={null}
          error={form.field("additions").error}
          onChange={(found) => {
            if (!found) return;
            const line = additions.find((one) => one.variant === found.value);
            form.change(
              "additions",
              line
                ? additions.map((one) =>
                    one === line ? { ...one, quantity: (one.quantity ?? 0) + 1 } : one,
                  )
                : [...additions, { variant: found.value, label: found.label, quantity: 1 }],
            );
          }}
        />
      </StepForm>
    </Section>
  );
}
