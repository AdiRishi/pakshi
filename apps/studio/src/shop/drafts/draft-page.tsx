import { describeThing } from "@repo/definition/values";
import { wireMoney, type WireMoney } from "@repo/definition/wire";
import { StaffRefusal } from "@repo/staff-client";
import {
  Button,
  Loaded,
  Mark,
  Notice,
  Section,
  StepForm,
  toast,
  useForm,
  useFormat,
  useUi,
} from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link, Navigate, useNavigate } from "@tanstack/react-router";
import { Copy, ExternalLink, Pencil } from "lucide-react";

import { ask, type Answer } from "../../api.ts";
import { Anchor } from "../../components/anchor.tsx";
import { useWords } from "../../i18n/words.ts";
import { MayBePaid } from "../../money/may-be-paid.tsx";
import { useMoney } from "../../money/names.ts";
import { NotFound } from "../../shell/not-found.tsx";
import { Page } from "../../shell/page.tsx";
import { useCountryName } from "../countries.ts";
import { useOrdersBack } from "../orders/back.tsx";
import { useOrderCall } from "../orders/use-order-call.ts";
import { words as orderWords } from "../orders/words.ts";
import { words } from "./words.ts";

type Draft = Answer<"orders.draft">;
type Review = Answer<"orders.review_draft">;
type Quote = Draft["quote"];

function Customer({
  draft,
  delivery = draft.quote.delivery,
}: {
  draft: Draft;
  delivery?: Quote["delivery"];
}) {
  const order = useWords(orderWords);
  const country = useCountryName();
  const { name, email, phone, address } = draft;
  const { line1, line2, city, region, postcode } = address;
  return (
    <Section title={order.buyer}>
      <div className="grid gap-1 wrap-anywhere">
        <strong>{name}</strong>
        <span>{email}</span>
        {phone && <span>{phone}</span>}
      </div>
      <p className="text-muted-foreground wrap-anywhere">
        {delivery.collects
          ? order.collects
          : [line1, line2, city, region, postcode, country(address.country)]
              .filter(Boolean)
              .join(", ")}
      </p>
    </Section>
  );
}

function samePrice(before: WireMoney, now: WireMoney | null) {
  return before.$money[0] === now?.$money[0] && before.$money[1] === now.$money[1];
}

function Price({
  amount,
  before,
}: {
  amount: Quote["total"] | null;
  before: Quote["total"] | null | undefined;
}) {
  const money = useMoney();
  const text = useWords(words);
  const changed = before && !samePrice(before, amount);
  return (
    <span className="flex flex-wrap justify-end gap-2 tabular-nums">
      {changed && (
        <s className="text-muted-foreground">
          <span className="sr-only">{text.previous} </span>
          {money(before)}
        </s>
      )}
      {changed && amount && <span className="sr-only">{text.now}</span>}
      {amount && <span>{money(amount)}</span>}
    </span>
  );
}

type Line = Quote["lines"][number];

function Availability({ line, before }: { line: Line; before: Line | undefined }) {
  const text = useWords(words);
  const { day, number } = useFormat();
  const describe = ({ quantity, waiting, comesOn }: Line) =>
    waiting === 0
      ? text.inStock
      : text.preorder(number(waiting), number(quantity), comesOn && day(comesOn));
  if (before && (before.waiting !== line.waiting || before.comesOn !== line.comesOn)) {
    return (
      <div className="mt-1 grid gap-1">
        <p className="text-muted-foreground">
          {text.previous} · {describe(before)}
        </p>
        <p className="font-medium">
          {text.now} · {describe(line)}
        </p>
      </div>
    );
  }
  return line.waiting > 0 && <p className="text-muted-foreground">{describe(line)}</p>;
}

function Lines({ quote, saved }: { quote: Quote; saved: Quote | null }) {
  const text = useWords(words);
  const money = useMoney();
  const order = useWords(orderWords);
  const removed = saved ? [...saved.lines] : [];
  const lines = quote.lines.map((line) => {
    const index = removed.findIndex(
      (item) => item.variant === line.variant && item.note === line.note,
    );
    return { line, before: index < 0 ? undefined : removed.splice(index, 1)[0] };
  });
  return (
    <>
      {saved && (
        <Notice tone="waiting">
          {samePrice(saved.total, quote.total)
            ? text.sameTotal(money(quote.total))
            : text.changed(money(saved.total), money(quote.total))}
        </Notice>
      )}
      <Section title={order.items}>
        <ul className="divide-border divide-y">
          {lines.map(({ line, before }, position) => (
            <li key={position} className="flex flex-wrap justify-between gap-3 py-2">
              <div className="min-w-0 flex-1 basis-36 wrap-anywhere">
                {before && before.quantity !== line.quantity && (
                  <s className="text-muted-foreground">{describeThing(before)}</s>
                )}
                <div className="font-medium">{describeThing(line)}</div>
                <Availability line={line} before={before} />
                {line.note && <p className="text-muted-foreground">{line.note}</p>}
              </div>
              <Price amount={line.gross} before={before?.gross} />
            </li>
          ))}
          {removed.map((line, position) => (
            <li
              key={`previous-${position}`}
              className="text-muted-foreground flex flex-wrap justify-between gap-3 py-2"
            >
              <s className="min-w-0 flex-1 basis-36 wrap-anywhere">
                {text.previous} · {[describeThing(line), line.note].filter(Boolean).join(" · ")}
              </s>
              <Price amount={null} before={line.gross} />
            </li>
          ))}
        </ul>
      </Section>
    </>
  );
}

function reduction(amount: WireMoney) {
  const [minor, currency] = amount.$money;
  return minor === 0 ? amount : wireMoney(-minor, currency);
}

function Amounts({
  quote,
  cash,
  saved,
  expired = false,
}: {
  quote: Quote;
  cash: boolean;
  saved: Quote | null;
  expired?: boolean;
}) {
  const text = useWords(words);
  const order = useWords(orderWords);
  const row = (
    label: string,
    amount: Quote["total"] | null,
    before?: Quote["total"] | null,
    strong = false,
  ) => (
    <div
      className={
        strong
          ? "border-border flex justify-between gap-3 border-t pt-2 font-semibold"
          : "flex justify-between gap-3"
      }
    >
      <dt className="wrap-anywhere">{label}</dt>
      <dd>
        <Price amount={amount} before={before} />
      </dd>
    </div>
  );
  return (
    <dl className="grid gap-2">
      {row(quote.delivery.name, quote.delivery.price, saved?.delivery.price)}
      {saved?.code &&
        saved.code !== quote.code &&
        row(order.code(saved.code), null, reduction(saved.discount))}
      {quote.code &&
        row(
          order.code(quote.code),
          reduction(quote.discount),
          saved?.code === quote.code ? reduction(saved.discount) : null,
        )}
      {(quote.fee.$money[0] > 0 || !!saved?.fee.$money[0]) && row(text.fee, quote.fee, saved?.fee)}
      {(quote.rounding.$money[0] > 0 || !!saved?.rounding.$money[0]) &&
        row(text.rounding, reduction(quote.rounding), saved && reduction(saved.rounding))}
      {(quote.tax || saved?.tax) && row(order.tax, quote.tax, saved?.tax)}
      {row(
        saved && !samePrice(saved.total, quote.total) ? text.revised : order.total,
        quote.total,
        saved?.total,
        true,
      )}
      {!expired && row(text.today, quote.dueNow, saved?.dueNow)}
      {!expired && row(cash ? text.door : text.later, quote.dueLater, saved?.dueLater)}
    </dl>
  );
}

function Hold({ draft }: { draft: Draft }) {
  const { momentInside } = useFormat();
  const text = useWords(words);
  if (draft.state === "expired")
    return <Notice tone="waiting">{draft.payment ? text.linkExpired : text.expired}</Notice>;
  if (draft.heldUntil === null || draft.state === "cancelled") return null;
  return (
    <Mark tone="good">
      {[draft.quote.delivery.location?.name, text.held(momentInside(draft.heldUntil))]
        .filter(Boolean)
        .join(" · ")}
    </Mark>
  );
}

export function DraftPage() {
  const { id } = getRouteApi("/studio/orders/drafts/$id").useParams();
  const { texts } = useUi();
  const draft = useQuery({
    ...ask("orders.draft", { id }),
    refetchInterval: ({ state: { data } }) => {
      if (data?.state !== "held" && data?.state !== "submitted") return false;
      const remaining = data.heldUntil === null ? 0 : data.heldUntil - Date.now();
      return remaining > 0 ? Math.min(remaining, 15_000) : 15_000;
    },
  });
  if (draft.error instanceof StaffRefusal && draft.error.code === "not_found") return <NotFound />;
  const copy = async (url: string) => {
    const { data } = await draft.refetch({ throwOnError: true });
    if (data?.url !== url) return;
    await navigator.clipboard.writeText(url);
    toast.success(texts.copied);
  };
  return <Loaded from={draft}>{(saved) => <Summary draft={saved} copy={copy} />}</Loaded>;
}

function Summary({ draft, copy }: { draft: Draft; copy: (url: string) => Promise<void> }) {
  const text = useWords(words);
  const order = useWords(orderWords);
  const back = useOrdersBack();
  const call = useOrderCall();
  const { state, id, revision, url, quote } = draft;
  const cash = draft.payBy === "cash";
  const shared = state === "submitted" && url !== null;
  const checking = state === "submitted" && url === null;
  const editable = state === "held" || state === "expired";
  if (state === "placed") return <Navigate to="/orders/$order" params={{ order: id }} replace />;
  return (
    <Page
      title={shared ? text.sent : state === "cancelled" ? text.cancelled : text.draft}
      facts={[draft.name, quote.total.$money[1]].join(" · ")}
      back={back}
      actions={
        editable
          ? [
              {
                label: text.edit,
                icon: <Pencil aria-hidden />,
                link: <Link to="/orders/drafts/$id/edit" params={{ id }} />,
              },
            ]
          : []
      }
      more={
        state === "cancelled" || checking
          ? []
          : [
              [
                {
                  label: text.cancel,
                  asks: {
                    kind: "delete",
                    question: text.cancelAsk,
                    consequence: text.cancelWhy,
                    confirm: text.cancel,
                  },
                  onAction: async () => {
                    await call("orders.cancel_draft", { id, revision });
                  },
                },
              ],
            ]
      }
      aside={
        <>
          <Customer draft={draft} />
          {state !== "cancelled" && !checking && (
            <Section title={state === "expired" ? text.expiredQuote : text.quote}>
              <Amounts
                quote={quote}
                saved={draft.previous}
                cash={cash}
                expired={state === "expired"}
              />
            </Section>
          )}
        </>
      }
    >
      {shared && <Notice tone="good">{text.waiting(draft.email)}</Notice>}
      {checking ? <MayBePaid payment={draft.payment} /> : <Hold draft={draft} />}
      <Lines quote={quote} saved={draft.previous} />
      {editable && (
        <Section title={text.terms}>
          <p>{cash ? order.cash : draft.deposit ? text.deposit : text.full}</p>
          {draft.deposit !== null && <p>{text.why}</p>}
          <div className="flex justify-end">
            {state === "expired" ? (
              <Button
                label={text.renew}
                variant="solid"
                link={<Link to="/orders/drafts/$id/edit" params={{ id }} />}
              />
            ) : (
              <Button
                label={cash || !quote.total.$money[0] ? text.reviewOrder : text.review}
                variant="solid"
                link={<Link to="/orders/drafts/$id/review" params={{ id }} />}
              />
            )}
          </div>
        </Section>
      )}
      {shared && (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            icon={<ExternalLink aria-hidden />}
            label={text.open}
            link={<Anchor href={url} target="_blank" />}
          />
          <Button
            icon={<Copy aria-hidden />}
            variant="quiet"
            isIconOnly
            label={text.copy}
            onAction={() => copy(url)}
          />
        </div>
      )}
    </Page>
  );
}

export function ReviewDraft() {
  const { id } = getRouteApi("/studio/orders/drafts/$id/review").useParams();
  const draft = useQuery(ask("orders.draft", { id }));
  return (
    <Loaded from={draft}>
      {(saved) =>
        saved.state === "held" ? (
          <Compare key={saved.revision} draft={saved} />
        ) : (
          <Navigate to="/orders/drafts/$id" params={{ id }} replace />
        )
      }
    </Loaded>
  );
}

function Compare({ draft }: { draft: Draft }) {
  const text = useWords(words);
  const { id, revision } = draft;
  const review = useQuery({
    ...ask("orders.review_draft", { id, revision }),
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
  return (
    <Page
      title={
        draft.payBy === "cash" || !draft.quote.total.$money[0] ? text.reviewOrder : text.review
      }
      facts={draft.name}
      back={{ label: text.draft, link: <Link to="/orders/drafts/$id" params={{ id }} /> }}
      aside={
        <Customer draft={draft} delivery={review.data?.current.delivery ?? draft.quote.delivery} />
      }
    >
      {review.error instanceof StaffRefusal && review.error.fields.includes("deposit") ? (
        <Notice
          tone="bad"
          actions={[
            {
              label: text.edit,
              link: <Link to="/orders/drafts/$id/edit" params={{ id }} />,
            },
          ]}
        >
          {review.error.message}
        </Notice>
      ) : (
        <Loaded from={review}>
          {(result) => (
            <Confirmation
              key={result.confirmation}
              draft={draft}
              review={result}
              retry={async () => {
                await review.refetch({ throwOnError: true });
              }}
            />
          )}
        </Loaded>
      )}
    </Page>
  );
}

function Confirmation({
  draft,
  review,
  retry,
}: {
  draft: Draft;
  review: Review;
  retry: () => Promise<void>;
}) {
  const text = useWords(words);
  const money = useMoney();
  const call = useOrderCall();
  const navigate = useNavigate();
  const { id, revision, email } = draft;
  const { saved, current, changed, confirmation } = review;
  const cash = draft.payBy === "cash";
  const link = !cash && current.total.$money[0] > 0;
  const consequence = link ? text.recipient(email) : text.receives(email);
  const form = useForm({
    saved: {},
    save: async () => {
      await call("orders.submit_draft", { id, revision, confirmation });
      await navigate({ to: "/orders/drafts/$id", params: { id }, replace: true });
    },
  });
  const previous = changed ? saved : null;
  return (
    <>
      <Lines quote={current} saved={previous} />
      <Section title={text.terms}>
        <Amounts quote={current} cash={cash} saved={previous} />
        {current.total.$money[0] === 0 && <p>{text.free}</p>}
        {link && current.dueLater.$money[0] > 0 && <p>{text.why}</p>}
        {form.problem ? (
          <Notice
            tone="bad"
            actions={[
              {
                label: text.retry,
                onAction: async () => {
                  await retry();
                  form.reset();
                },
              },
            ]}
          >
            {form.problem}
          </Notice>
        ) : (
          <StepForm
            form={form}
            submit={link ? text.send(money(current.dueNow)) : text.place}
            needsPerson={{ kind: "send", consequence }}
          >
            <p className="wrap-anywhere">{consequence}</p>
          </StepForm>
        )}
      </Section>
    </>
  );
}
