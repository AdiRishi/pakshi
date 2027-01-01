import { describeThing, nameOfThing } from "@repo/definition/values";
import {
  Button,
  CheckField,
  Empty,
  Facts,
  Loaded,
  Notice,
  Section,
  SelectField,
  StepForm,
  toast,
  useForm,
  useFormat,
} from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { api, ask, type Answer } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { useMoney } from "../../money/names.ts";
import { Page } from "../../shell/page.tsx";
import { followsSales, type Order } from "../data.ts";
import { words as stockWords } from "../stock/words.ts";
import { Buyer, useBuyerAccess } from "./beside.tsx";
import { editWords } from "./edit-words.ts";
import { progressWords } from "./progress-words.ts";
import { EditItems } from "./proposals.tsx";
import { revisionWords } from "./revision-words.ts";
import { useOrderCall } from "./use-order-call.ts";
import { nameOf } from "./use-queue.ts";
import { words } from "./words.ts";

type Review = Answer<"orders.review_revision">;
type Revisions = Answer<"orders.revisions">;

function Beside({ order }: { order: Order }) {
  const text = useWords(revisionWords);
  const labels = useWords(words);
  const money = useMoney();
  const progress = useWords(progressWords);
  const { funding } = order;
  const { contacts, erased } = useBuyerAccess(order);
  return (
    <>
      {contacts && !erased && <Buyer order={order} />}
      {funding && (
        <Section title={text.current}>
          <Facts
            items={[
              [labels.total, money(order.total)],
              [text.paid, money(funding.paid)],
              [labels.refunded, funding.refunded.$money[0] > 0 && money(funding.refunded)],
              [progress.kept, funding.refunded.$money[0] > 0 && money(funding.retained)],
              [text.due, money(funding.due)],
              [text.credit, funding.credit.$money[0] > 0 && money(funding.credit)],
              [text.checking, funding.checking.$money[0] > 0 && money(funding.checking)],
            ]}
          />
        </Section>
      )}
    </>
  );
}

function Shipped({ order }: { order: Order }) {
  const text = useWords(revisionWords);
  const labels = useWords(words);
  const parcels = order.parcels.filter((one) => one.sentAt !== null);
  if (!parcels.length) return null;
  return (
    <Section title={text.shipped} description={text.stays}>
      {parcels.map(({ id, number, things }) => (
        <div key={id} className="grid gap-1 wrap-anywhere">
          <strong>{labels.parcel(number)}</strong>
          {things.map(({ line, quantity, returned }) => {
            const item = order.lines.find((one) => one.id === line);
            return (
              item && (
                <span key={line}>
                  {describeThing({ ...item, quantity })}
                  {returned > 0 && (
                    <span className="text-muted-foreground"> · {labels.cameBack(returned)}</span>
                  )}
                </span>
              )
            );
          })}
        </div>
      ))}
    </Section>
  );
}

export function RevisionPage() {
  const { order } = getRouteApi("/studio/orders/$order/edit").useParams();
  const query = useQuery(ask("orders.get", { order }));
  return <Loaded from={query}>{(saved) => <Editor key={saved.id} order={saved} />}</Loaded>;
}

function Editor({ order }: { order: Order }) {
  const text = useWords(revisionWords);
  const labels = useWords(words);
  const name = nameOf(order);
  const edits = useWords(editWords);
  const [multiple, setMultiple] = useState(false);
  const query = useQuery({ ...ask("orders.revisions", { id: order.id }), ...followsSales });
  const link = <Link to="/orders/$order" params={{ order: name }} />;
  return (
    <Page
      title={text.edit}
      back={{ label: labels.order(name), link }}
      facts={order.buyer.name}
      aside={<Beside order={order} />}
    >
      <Loaded from={query}>
        {(revisions) => {
          const { revision, editable, outstanding, proposals } = revisions;
          if (revision !== order.revision)
            return (
              <Notice tone="waiting" actions={[{ label: text.open, link }]}>
                {text.changed}
              </Notice>
            );
          const pending = proposals.some((entry) => entry.status === "pending");
          if (!outstanding.length && !pending)
            return <Empty title={text.none} action={{ label: text.open, link }} />;
          const full = pending || multiple || !editable.length;
          return (
            <>
              {!pending && editable.length > 0 && (
                <div>
                  <Button
                    label={full ? edits.single : edits.edit}
                    onAction={() => setMultiple(!full)}
                  />
                </div>
              )}
              {full ? (
                <EditItems key={revision} order={order} revisions={revisions} />
              ) : (
                <Choose key={revision} order={order} editable={editable} />
              )}
            </>
          );
        }}
      </Loaded>
      <Shipped order={order} />
    </Page>
  );
}

function Choose({ order, editable }: { order: Order; editable: Revisions["editable"] }) {
  const text = useWords(revisionWords);
  const money = useMoney();
  const [selected, setSelected] = useState(editable[0]?.line);
  const [variant, setVariant] = useState<string | null>(null);
  const choices = editable.flatMap(({ line, variants }) => {
    const item = order.lines.find((one) => one.id === line);
    return item ? [{ value: line, label: describeThing(item), item, variants }] : [];
  });
  const current = choices.find((one) => one.value === selected);
  return (
    <Section title={text.original}>
      {choices.length > 1 && (
        <SelectField
          label={text.original}
          choices={choices}
          value={selected ?? null}
          onChange={(line) => {
            if (line) {
              setSelected(line);
              setVariant(null);
            }
          }}
        />
      )}
      {current && (
        <>
          <p className="flex flex-wrap justify-between gap-2">
            <strong className="wrap-anywhere">{current.label}</strong>
            <span>{money(current.item.total)}</span>
          </p>
          <SelectField
            label={text.replacement}
            choices={current.variants.map(({ variant, options, sku }) => ({
              value: variant,
              label: [nameOfThing({ title: current.item.title, options }), sku]
                .filter(Boolean)
                .join(" · "),
            }))}
            value={variant}
            onChange={setVariant}
          />
          {variant && <Preview order={order} line={current.value} variant={variant} />}
        </>
      )}
    </Section>
  );
}

type Choice = Pick<Review, "line" | "variant">;

function Preview({ order, line, variant }: { order: Order } & Choice) {
  const text = useWords(revisionWords);
  const { money } = useFormat();
  const query = useQuery({
    ...ask("orders.review_revision", { id: order.id, revision: order.revision, line, variant }),
    retry: false,
    gcTime: 0,
  });
  return (
    <Loaded from={query}>
      {(review) => (
        <>
          <Facts items={[[text.difference, money(review.difference, review.currency)]]} />
          <Stock review={review} />
          <div className="flex justify-end">
            <Button
              variant="solid"
              label={text.review}
              link={
                <Link
                  to="/orders/$order/edit/review"
                  params={{ order: nameOf(order) }}
                  search={{ line, variant }}
                />
              }
            />
          </div>
        </>
      )}
    </Loaded>
  );
}

function Stock({ review }: { review: Review }) {
  const { stock } = review;
  const { unnamed } = useWords(stockWords);
  const text = useWords(revisionWords);
  const { number } = useFormat();
  return (
    <div className="grid gap-1">
      <strong>{text.commitments}</strong>
      {!stock.length && <p>{text.unchanged}</p>}
      {stock.map(({ location, item, itemName, units, name }) => (
        <p className="flex flex-wrap justify-between gap-2" key={JSON.stringify([item, location])}>
          <span>
            {units > 0
              ? text.release(itemName ?? unnamed, number(units))
              : text.reserve(itemName ?? unnamed, number(-units))}
          </span>
          <span>{name ?? text.unassigned}</span>
        </p>
      ))}
    </div>
  );
}

const reviewRoute = getRouteApi("/studio/orders/$order/edit/review");
export function RevisionReview() {
  const { order } = reviewRoute.useParams();
  const { line, variant } = reviewRoute.useSearch();
  const query = useQuery(ask("orders.get", { order }));
  return (
    <Loaded from={query}>
      {(saved) => <ReviewPage order={saved} line={line} variant={variant} />}
    </Loaded>
  );
}

function ReviewPage({ order, line, variant }: { order: Order } & Choice) {
  const text = useWords(revisionWords);
  const label = useWords(words);
  const name = nameOf(order);
  const input = { id: order.id, revision: order.revision, line, variant };
  const query = useQuery({
    queryKey: ["orders.review_revision", input, "confirm"],
    queryFn: () => api.call("orders.review_revision", input),
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
  });
  return (
    <Page
      title={text.confirm}
      facts={label.order(name)}
      back={{ label: text.title, link: <Link to="/orders/$order/edit" params={{ order: name }} /> }}
      aside={<Beside order={order} />}
    >
      <Loaded from={query}>
        {(review) => <Confirm key={review.reviewed} review={review} order={order} />}
      </Loaded>
    </Page>
  );
}

function Confirm({ order, review }: { order: Order; review: Review }) {
  const text = useWords(revisionWords);
  const labels = useWords(words);
  const { money } = useFormat();
  const call = useOrderCall();
  const navigate = useNavigate();
  const {
    before,
    after,
    number,
    requiresApproval,
    currency,
    notifyBuyer,
    difference,
    due,
    credit,
  } = review;
  const amount = (value: number) => money(value, currency);
  const consequence = notifyBuyer ? text.summary(order.buyer.email) : text.noEmail;
  const form = useForm({
    saved: { buyerApproved: false },
    check: ({ buyerApproved }) => ({
      buyerApproved: requiresApproval && !buyerApproved ? text.required : undefined,
    }),
    save: async ({ buyerApproved }) => {
      const { id, line, variant, revision, reviewed } = review;
      await call("orders.apply_revision", { id, line, variant, revision, reviewed, buyerApproved });
      toast.success(text.saved);
      await navigate({ to: "/orders/$order", params: { order: nameOf(order) }, replace: true });
    },
  });
  const item = (one: Review["before"]) =>
    [describeThing(one), one.sku, amount(one.value)].filter(Boolean).join(" · ");
  return (
    <>
      <Section title={text.revision(number)}>
        <Facts
          items={[
            [text.original, item(before)],
            [text.replacement, item(after)],
            [text.difference, amount(difference)],
            [text.previous, amount(before.total)],
            [labels.total, <strong key="total">{amount(after.total)}</strong>],
            [labels.tax, order.tax && amount(after.tax)],
            [text.taxDifference, review.taxDifference !== 0 && amount(review.taxDifference)],
            [text.due, amount(due)],
            [text.credit, (difference < 0 || credit > 0) && amount(credit)],
          ]}
        />
        <Stock review={review} />
      </Section>
      <Shipped order={order} />
      <Section title={text.notification}>
        {form.problem ? (
          <Notice
            tone="bad"
            actions={[
              {
                label: text.again,
                link: <Link to="/orders/$order/edit" params={{ order: nameOf(order) }} />,
              },
            ]}
          >
            {form.problem}
          </Notice>
        ) : (
          <StepForm form={form} needsPerson={{ kind: "send", consequence }} submit={text.save}>
            <p className="wrap-anywhere">{consequence}</p>
            {due > 0 && difference !== 0 && (
              <p>{order.payBy === "cash" ? text.cash : text.balance}</p>
            )}
            {credit > 0 && <p>{text.excess}</p>}
            {requiresApproval && (
              <CheckField label={text.approval} {...form.field("buyerApproved")} />
            )}
          </StepForm>
        )}
      </Section>
    </>
  );
}
