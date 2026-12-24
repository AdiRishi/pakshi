import { useHydrated } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import type { useBasket } from "../basket";
import type { Locale } from "../locale";
import { formatMoney } from "../money";
import {
  type Basket,
  type Catalogue,
  type Quote,
  type Review,
  addressFields,
  contactFields,
  prepareBasket,
} from "../shop";
import { shopMessages } from "../shop-messages";
import { QuietButton, TextButton } from "./account-fields";
import { Button } from "./button";
import { SignInStep } from "./sign-in-step";

const contactInputs = [
  { name: "name", autoComplete: "name" },
  { name: "email", autoComplete: "email" },
] as const;
const addressInputs = [
  { name: "line1", autoComplete: "address-line1" },
  { name: "line2", autoComplete: "address-line2" },
  { name: "city", autoComplete: "address-level2" },
  { name: "postalCode", autoComplete: "postal-code" },
] as const;

const codeProblems = new Set<string>(["discount", "giftCard", "giftCardLength"]);

type FieldName = (typeof contactInputs | typeof addressInputs)[number]["name"];
type Problem = "delivery" | "discount" | "giftCard" | "giftCardLength" | FieldName;

interface BasketFormProps {
  basket: Basket;
  catalogue: Catalogue;
  store: ReturnType<typeof useBasket>;
  locale: Locale;
  notice: string | null;
  onNotice: (notice: string | null) => void;
  onReady: (quote: Quote) => void;
}

export function BasketForm({
  basket,
  catalogue,
  store: { saving, save, update, retry, reload },
  locale,
  notice,
  onNotice,
  onReady,
}: BasketFormProps) {
  const t = shopMessages[locale];
  const form = useRef<HTMLFormElement>(null);
  const alert = useRef<HTMLDivElement>(null);
  const hydrated = useHydrated();
  const [methodId, setMethodId] = useState(basket.delivery?.methodId);
  const [fields, setFields] = useState<Partial<Record<FieldName, string>>>({
    ...basket.delivery?.address,
    ...basket.contact,
  });
  const [discountCode, setDiscountCode] = useState(basket.discountCode ?? "");
  const [giftCard, setGiftCard] = useState("");
  const [problems, setProblems] = useState<readonly Problem[]>([]);
  const [reviewing, setReviewing] = useState(false);
  const [signingIn, setSigningIn] = useState(false);

  const items = new Map(catalogue.items.map((item) => [item.variantId, item]));
  const goods = basket.lines.some(
    ({ variantId }) => items.get(variantId)?.fulfilment.kind === "physical",
  );
  const method = catalogue.shipping.find(({ id }) => id === methodId);
  const posted = goods && method?.kind === "shipping";
  const subtotal = basket.lines.reduce(
    (total, { variantId, quantity }) => total + (items.get(variantId)?.unitPrice ?? 0) * quantity,
    0,
  );
  const busy = saving === "pending" || reviewing;

  useEffect(() => {
    if (problems.length > 0)
      form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [problems]);
  useEffect(() => {
    if (notice) alert.current?.focus();
  }, [notice]);

  function setQuantity(variantId: string, quantity: number) {
    update((contents) => ({
      ...contents,
      lines:
        quantity === 0
          ? contents.lines.filter((line) => line.variantId !== variantId)
          : contents.lines.map((line) =>
              line.variantId === variantId ? { ...line, quantity } : line,
            ),
    }));
  }

  function explain(review: Exclude<Review, { status: "ready" }>) {
    if (review.status === "forbidden") return onNotice(t.blocked.other);
    if (review.status === "incomplete") {
      if (review.requirements.includes("recipient")) return setSigningIn(true);
      if (review.requirements.includes("contact")) return setProblems(["name"]);
      return setProblems([review.requirements.includes("delivery") ? "delivery" : "line1"]);
    }
    switch (review.reason) {
      case "discount":
      case "giftCard":
        return setProblems([review.reason]);
      case "stock":
      case "unavailable":
      case "changed":
        reload();
        return onNotice(t.blocked[review.reason]);
      default:
        return onNotice(t.blocked.other);
    }
  }

  function review() {
    if (busy || saving === "unanswered") return;
    onNotice(null);
    const found: Problem[] = [];
    const contact = contactFields.safeParse(fields);
    const address = addressFields.safeParse({
      ...fields,
      line2: fields.line2?.trim() || undefined,
      country: "GB",
    });
    const missing = new Set(
      [...(goods ? [contact] : []), ...(posted ? [address] : [])].flatMap(
        ({ error }) => error?.issues.map(({ path }) => path[0]) ?? [],
      ),
    );
    if (goods && !method) found.push("delivery");
    for (const { name } of [...contactInputs, ...addressInputs])
      if (missing.has(name)) found.push(name);
    const card = giftCard.trim();
    if (card && card.length < 16) found.push("giftCardLength");
    setProblems(found);
    if (found.length > 0) return;

    setReviewing(true);
    save(({ lines }) => ({
      lines,
      delivery:
        goods && methodId
          ? { methodId, ...(posted && address.success && { address: address.data }) }
          : undefined,
      contact: goods && contact.success ? contact.data : undefined,
      discountCode: discountCode.trim() || undefined,
      ...(card && { giftCardCode: card }),
    }))
      .then(async (saved) => {
        if (!saved) return;
        const result = await prepareBasket({
          data: { cartId: saved.cartId, idempotencyKey: crypto.randomUUID() },
        });
        if (result.status === "ready") onReady(result.quote);
        else explain(result);
      })
      .catch(() => onNotice(t.reviewFailed))
      .finally(() => setReviewing(false));
  }

  if (signingIn) {
    return (
      <div className="max-w-[26rem]">
        <SignInStep
          locale={locale}
          title={t.signInTitle}
          hint={t.signInHint}
          onSignedIn={() => {
            setSigningIn(false);
            review();
          }}
        >
          <TextButton pending={false} onClick={() => setSigningIn(false)}>
            {t.changeOrder}
          </TextButton>
        </SignInStep>
      </div>
    );
  }

  const problemText = (name: Problem, text: string) =>
    problems.includes(name) && (
      <p id={`${name}-problem`} className="mt-2 font-medium text-red-800">
        {text}
      </p>
    );
  const invalid = (name: Problem) =>
    problems.includes(name)
      ? ({ "aria-invalid": true, "aria-describedby": `${name}-problem` } as const)
      : {};
  const input = ({ name, autoComplete }: { name: FieldName; autoComplete: string }) => (
    <div key={name}>
      <label htmlFor={name} className="mb-2 block font-bold">
        {t.fields[name]}
        {name === "line2" && <span className="ml-2 font-normal text-slate-700">{t.optional}</span>}
      </label>
      <input
        id={name}
        name={name}
        type={name === "email" ? "email" : "text"}
        autoComplete={autoComplete}
        maxLength={256}
        required={name !== "line2"}
        value={fields[name] ?? ""}
        {...invalid(name)}
        onChange={({ target }) => setFields({ ...fields, [name]: target.value })}
      />
      {problemText(name, name === "email" ? t.emailInvalid : t.fieldMissing)}
    </div>
  );
  const warning =
    saving === "unanswered" ? t.saveUnanswered : saving === "refused" ? t.saveRefused : notice;

  return (
    <form
      ref={form}
      method="post"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        review();
      }}
      className="grid gap-x-24 gap-y-12 lg:grid-cols-[minmax(0,1fr)_24rem]"
    >
      <div className="min-w-0">
        {warning && (
          <div
            ref={alert}
            tabIndex={-1}
            role="alert"
            className="mb-10 max-w-[38rem] rounded-lg bg-amber-100 p-4"
          >
            {warning}
            {saving === "unanswered" && (
              <QuietButton className="mt-3 block" onClick={retry}>
                {t.retrySave}
              </QuietButton>
            )}
          </div>
        )}
        <ul>
          {basket.lines.map(({ variantId, quantity }) => {
            const item = items.get(variantId);
            const name = item?.title ?? variantId;
            const single = item?.fulfilment.kind === "access";
            const most = Math.min(item?.available ?? 1, 99);
            return (
              <li
                key={variantId}
                className="border-ink/15 grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-6 gap-y-3 border-b py-6 first:pt-0"
              >
                <div>
                  <h2 className="text-xl! leading-snug! tracking-tight!">{name}</h2>
                  <p className="text-slate-700">
                    {!item
                      ? t.noLongerSold
                      : single
                        ? t.recording
                        : item.variantTitle !== item.title && item.variantTitle}
                  </p>
                </div>
                <p className="text-lg font-bold tabular-nums">
                  {item && formatMoney(item.unitPrice * quantity, locale)}
                </p>
                <div className="col-span-2 flex items-center gap-6">
                  {item && !single && (
                    <div className="border-ink flex items-center rounded-lg border-2">
                      <Step
                        label={t.fewer(name)}
                        disabled={busy || quantity === 1}
                        onStep={() => setQuantity(variantId, quantity - 1)}
                      >
                        −
                      </Step>
                      <output
                        aria-label={t.quantity(name)}
                        className="min-w-8 text-center text-lg font-bold tabular-nums"
                      >
                        {quantity}
                      </output>
                      <Step
                        label={t.more(name)}
                        disabled={busy || quantity >= most}
                        onStep={() => setQuantity(variantId, quantity + 1)}
                      >
                        +
                      </Step>
                    </div>
                  )}
                  <TextButton
                    pending={busy}
                    aria-label={t.removeNamed(name)}
                    onClick={() => setQuantity(variantId, 0)}
                  >
                    {t.remove}
                  </TextButton>
                </div>
              </li>
            );
          })}
        </ul>

        {goods && (
          <fieldset disabled={!hydrated} className="mt-12 min-w-0">
            <legend className="mb-4 text-2xl font-bold tracking-[-0.03em]">{t.delivery}</legend>
            <div className="grid gap-3">
              {catalogue.shipping.map(({ id, label, amount, freeAbove }) => (
                <label key={id} className="tick">
                  <input
                    type="radio"
                    name="delivery"
                    value={id}
                    checked={id === methodId}
                    {...invalid("delivery")}
                    onChange={() => setMethodId(id)}
                  />
                  <span className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] gap-x-4">
                    <span className="font-bold">{label}</span>
                    <span className="tabular-nums">
                      {amount === 0 ? t.freeDelivery : formatMoney(amount, locale)}
                    </span>
                    {amount > 0 && freeAbove !== undefined && (
                      <span className="text-slate-700">
                        {t.freeAbove(formatMoney(freeAbove, locale))}
                      </span>
                    )}
                  </span>
                </label>
              ))}
            </div>
            {problemText("delivery", t.deliveryMissing)}
          </fieldset>
        )}

        {goods && (
          <fieldset disabled={!hydrated} className="mt-10 min-w-0">
            <legend className="text-2xl font-bold tracking-[-0.03em]">{t.contact}</legend>
            <p className="mt-1 mb-5">{t.contactHint}</p>
            <div className="grid max-w-[30rem] gap-5">{contactInputs.map(input)}</div>
          </fieldset>
        )}

        {posted && (
          <fieldset disabled={!hydrated} className="mt-10 min-w-0">
            <legend className="text-2xl font-bold tracking-[-0.03em]">{t.address}</legend>
            <p className="mt-1 mb-5">{t.addressHint}</p>
            <div className="grid max-w-[30rem] gap-5">{addressInputs.map(input)}</div>
          </fieldset>
        )}
      </div>

      <div className="lg:sticky lg:top-10 lg:self-start">
        <dl className="flex items-baseline justify-between text-2xl font-bold tracking-tight">
          <dt>{t.subtotal}</dt>
          <dd className="tabular-nums">{formatMoney(subtotal, locale)}</dd>
        </dl>
        <details
          className="codes border-ink/15 mt-6 border-y py-4"
          open={
            Boolean(basket.discountCode) ||
            basket.hasGiftCard ||
            problems.some((problem) => codeProblems.has(problem)) ||
            undefined
          }
        >
          <summary className="font-bold">{t.codes}</summary>
          <div className="grid gap-5 pt-5 pb-2">
            <div>
              <label htmlFor="discount-code" className="mb-2 block font-medium">
                {t.discountCode}
              </label>
              <input
                id="discount-code"
                autoComplete="off"
                autoCapitalize="characters"
                maxLength={256}
                value={discountCode}
                readOnly={!hydrated}
                {...invalid("discount")}
                onChange={({ target }) => setDiscountCode(target.value)}
              />
              {problemText("discount", t.discountRefused)}
            </div>
            {basket.hasGiftCard ? (
              <div>
                <p className="flex items-center justify-between gap-4">
                  <span className="font-medium">{t.giftCardAdded}</span>
                  <button
                    type="button"
                    className="link py-2 font-medium"
                    aria-disabled={busy}
                    onClick={() => {
                      setProblems([]);
                      setGiftCard("");
                      update((contents) => ({ ...contents, giftCardCode: null }));
                    }}
                  >
                    {t.remove}
                  </button>
                </p>
                {problemText("giftCard", t.giftCardRefused)}
              </div>
            ) : (
              <div>
                <label htmlFor="gift-card" className="mb-2 block font-medium">
                  {t.giftCard}
                </label>
                <input
                  id="gift-card"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={256}
                  value={giftCard}
                  readOnly={!hydrated}
                  {...invalid("giftCardLength")}
                  onChange={({ target }) => setGiftCard(target.value)}
                />
                {problemText("giftCardLength", t.giftCardInvalid)}
              </div>
            )}
          </div>
        </details>
        <Button pending={busy} className="mt-6 w-full">
          {reviewing ? t.reviewing : t.review}
        </Button>
      </div>
    </form>
  );
}

interface StepProps {
  label: string;
  disabled: boolean;
  children: string;
  onStep: () => void;
}

function Step({ label, disabled, children, onStep }: StepProps) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-disabled={disabled}
      className="grid size-11 place-items-center text-xl font-bold aria-disabled:opacity-35"
      onClick={() => {
        if (!disabled) onStep();
      }}
    >
      {children}
    </button>
  );
}
