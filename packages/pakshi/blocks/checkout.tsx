import type { OpenedCheckout } from "pakshi";
import { ActionForm, Time, useQuery } from "pakshi/react";
import { useState, type ComponentProps, type ReactNode } from "react";

import { openCheckout, placeOrder } from "./checkout-actions";
import { control, label, link, mistake, notice, strong } from "./parts";
import { heading, purchase, Row, side } from "./purchase";

/** Write these in the language of your site. */
const words = {
  title: "Guest checkout",
  lead: "No account needed.",
  contact: "Contact",
  changes: "Review your changes",
  previous: "Previous total",
  accept: (amount: string) => `I accept the new total of ${amount}.`,
  deposit: "Deposit today",
  balance: "Balance",
  pickup: "Balance before pickup",
  ship: "Balance before dispatch",
  today: "Due today",
  tax: "Included tax",
  payDeposit: (amount: string) => `Pay ${amount} deposit`,
  balanceHelp: (amount: string) =>
    `We'll email you a link to pay the remaining ${amount}. We won't charge you automatically.`,
  over: "This checkout isn't open any more",
  overWhy: "Go back to your basket and check out again.",
  nothing: "Nothing is left to order",
  nothingWhy: "Everything in your basket is sold out or gone. You haven't been charged.",
  order: "Your order",
  email: "Email address",
  name: "Name",
  phone: "Phone number",
  optional: (name: string) => `${name} (optional)`,
  country: "Country",
  choose: "Choose one",
  deliveryAsk: "How should it reach you?",
  free: "free",
  discount: (code: string) => `Discount ${code}`,
  delivery: "Delivery",
  total: "Total",
  expected: "We expect this in stock on",
  payment: "How would you like to pay?",
  payNow: "Pay now",
  cash: "Cash on delivery",
  rounding: "Rounding",
  orderFor: (amount: string) => `Order for ${amount}`,
  pay: (amount: string) => `Pay ${amount}`,
  place: "Place the order",
  noScript: "This page needs JavaScript.",
  otherPage: "Check out on a page without it",
  offline: "Check your connection and choose again.",
};

/** `checkout` is what `openCheckout` gives, from the loader of your page. */
export function Checkout({ checkout }: { readonly checkout: OpenedCheckout | null }) {
  if (!checkout) return <Instead title={words.over} why={words.overWhy} />;

  return <Open first={checkout} />;
}

const Instead = ({ title, why }: { readonly title: string; readonly why: string }) => (
  <div data-block="checkout" className="grid max-w-xl content-start gap-6">
    <h1 className="m-0 text-3xl font-semibold">{title}</h1>
    <p className={notice}>{why}</p>
  </div>
);

function Open({ first }: { readonly first: OpenedCheckout }) {
  const { country, line1, line2, city, region, postcode } = first.typed;
  const [chosen, choose] = useState({ country, line1, line2, city, region, postcode });
  type Offer = Pick<OpenedCheckout["deliveries"][number], "seen" | "total">;
  const [submitted, setSubmitted] = useState<Offer>();
  const [expanded, expand] = useState(false);
  const { data, pending, error } = useQuery(openCheckout, {
    ...chosen,
    previousSeen: submitted?.seen ?? null,
  });
  const now = data ?? first;
  const [delivery, setDelivery] = useState(first.deliveryId);
  const way =
    now.deliveries.find(({ id }) => id === delivery) ??
    now.deliveries.find(({ id }) => id === now.deliveryId);
  const [atDoor, setAtDoor] = useState(first.payBy === "cash");
  const cash = (atDoor || !now.online) && way?.cash;
  const payment = cash || way;
  const seen = payment?.seen;
  const deposit = !cash && way?.deposit;
  const balance = !cash && way?.balance;
  const [accepted, accept] = useState<string>();
  const [pressed, press] = useState<Offer>();
  // Leaving the last address field can change the quote before the click.
  const rememberOffer = () => press(payment);
  // Whoever could only collect it can write an address, and see whether somebody goes there.
  const hasAddress =
    (way && !way.collects) || (now.noDelivery !== null && now.noDelivery !== "not_in_country");
  if (data === null) return <Instead title={words.over} why={words.overWhy} />;
  if (!now.lines.length) return <Instead title={words.nothing} why={words.nothingWhy} />;
  return (
    <div
      data-block="checkout"
      className={purchase}
      onSubmit={() => {
        setSubmitted(pressed ?? payment);
        press(undefined);
        accept(undefined);
      }}
    >
      <div className="md:col-span-2">
        <h1 className="m-0 text-3xl font-semibold">{words.title}</h1>
        <p className="mt-2 mb-0">{words.lead}</p>
      </div>
      {now.requiresAcceptance && (
        <output className={`${notice} md:col-span-2`}>
          <strong>{words.changes}</strong>
          {now.changes.map((change) => (
            <span key={change}>{change}</span>
          ))}
          {now.codeProblem && <span>{now.codeProblem}</span>}
          {submitted && payment && submitted.total.text !== payment.total.text && (
            <span>
              {words.previous} {submitted.total.text}. {words.total} {payment.total.text}
            </span>
          )}
        </output>
      )}
      <section className={`${side} md:order-last`} aria-label={words.order} aria-busy={pending}>
        <button
          type="button"
          aria-expanded={expanded}
          className="flex min-h-11 items-center justify-between border-0 bg-transparent text-inherit md:hidden"
          onClick={() => expand(!expanded)}
        >
          {words.order} {payment?.total.text}{" "}
          {deposit && (
            <strong>
              {words.today} {deposit.text}
            </strong>
          )}{" "}
          {expanded ? "−" : "+"}
        </button>
        <div className={expanded ? "" : "hidden md:block"}>
          <h2 className={heading}>{words.order}</h2>
          <dl className="divide-border border-border m-0 divide-y border-y">
            {now.lines.map(({ title, options, quantity, note, total, image }, index) => (
              <Row
                key={index}
                name={
                  <>
                    {image && (
                      <img
                        src={image.url}
                        alt=""
                        className="me-3 size-12 rounded-lg object-cover align-middle"
                      />
                    )}
                    {[title, ...Object.values(options)].join(", ")}
                  </>
                }
                help={[quantity > 1 && `× ${quantity}`, note].filter(Boolean).join(", ")}
                amount={total.text}
              />
            ))}
            {now.discount && (
              <Row
                name={words.discount(now.discount.code)}
                amount={`−${now.discount.amount.text}`}
              />
            )}
            {way && (
              <Row
                name={words.delivery}
                amount={way.price.minorUnits ? way.price.text : words.free}
              />
            )}
            {cash && cash.fee.minorUnits > 0 && <Row name={words.cash} amount={cash.fee.text} />}
            {cash && cash.rounding.minorUnits > 0 && (
              <Row name={words.rounding} amount={`−${cash.rounding.text}`} />
            )}
            {payment?.tax && <Row name={words.tax} amount={payment.tax.text} />}
            {payment && (
              <Row
                name={words.total}
                amount={<strong aria-live="polite">{payment.total.text}</strong>}
              />
            )}
            {deposit && <Row name={words.deposit} amount={deposit.text} />}
            {balance && <Row name={words.balance} amount={balance.text} />}
          </dl>
        </div>
      </section>
      <noscript className="md:col-span-2">
        <p className={notice}>
          {words.noScript}{" "}
          <a href={now.pakshiPage} className={link}>
            {words.otherPage}
          </a>
        </p>
      </noscript>
      <ActionForm
        action={placeOrder}
        noValidate
        className="grid min-w-0 gap-5"
        onKeyDown={(event) => {
          if (
            event.key === "Enter" ||
            (event.key === " " && event.target instanceof HTMLButtonElement)
          ) {
            if (event.repeat) event.preventDefault();
            else rememberOffer();
          }
        }}
      >
        {(form) => {
          const phoneRequired = now.phoneRequired && !way?.collects;
          const input = (name: Exclude<keyof OpenedCheckout["typed"], "country">) => {
            const { defaultValue = now.typed[name], ...attributes } = form.field(name);
            return { ...attributes, defaultValue, error: form.errors[name] };
          };
          return (
            <>
              <div className="grid gap-4">
                <h2 className={`${heading} col-span-2`}>{words.contact}</h2>
                <Input
                  {...input("email")}
                  label={words.email}
                  type="email"
                  autoComplete="email"
                  required
                />
                <Input {...input("name")} label={words.name} autoComplete="name" required />
                <Input
                  {...input("phone")}
                  label={phoneRequired ? words.phone : words.optional(words.phone)}
                  type="tel"
                  autoComplete="tel"
                  required={phoneRequired}
                />
                <h2 className={`${heading} border-border col-span-2 border-t pt-5`}>
                  {words.delivery}
                </h2>
                {now.countries.length > 1 ? (
                  <Select
                    {...form.field("country")}
                    label={words.country}
                    choices={now.countries}
                    autoComplete="country"
                    value={chosen.country}
                    onChange={({ target: { value } }) =>
                      choose((before) =>
                        before.country === value
                          ? before
                          : { ...before, country: value, region: "", postcode: "" },
                      )
                    }
                  />
                ) : (
                  <input type="hidden" name="country" value={now.country} readOnly />
                )}
              </div>
              {now.noDeliveryMessage && <output className={notice}>{now.noDeliveryMessage}</output>}
              {way && (
                <fieldset className="m-0 grid gap-2 border-0 p-0">
                  <legend className={label}>{words.deliveryAsk}</legend>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {now.deliveries.map(({ id, name, help, price }) => (
                      <label
                        key={id}
                        className="border-border has-checked:border-primary has-checked:bg-muted flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border p-3"
                      >
                        <input
                          type="radio"
                          name="delivery"
                          value={id}
                          checked={id === way.id}
                          onChange={() => {
                            accept(undefined);
                            setDelivery(id);
                          }}
                          className="accent-primary mt-1 size-4"
                        />
                        <span>
                          {name}, <strong>{price.minorUnits ? price.text : words.free}</strong>
                          {help && <span className="block text-sm">{help}</span>}
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
              <div className={hasAddress ? "grid grid-cols-2 gap-4" : "hidden"}>
                {now.address.map(
                  ({ name, required, problem, isShort, inputMode, choices, ...part }) => {
                    const isNeeded = required && !way?.collects;
                    const typed = input(name);
                    const about = {
                      ...typed,
                      ...(problem !== null && {
                        error: problem,
                        "aria-invalid": true,
                        "aria-description": problem,
                      }),
                      label: isNeeded ? part.label : words.optional(part.label),
                      autoComplete: part.autoComplete,
                      required: isNeeded,
                      wide: !isShort,
                    };
                    const remember = (value: string) =>
                      choose((before) => ({ ...before, [name]: value }));
                    // Another country has other states and postcodes, and the postcode can say the state.
                    const own = name === "region" || name === "postcode" ? now.country : "";
                    return choices.length ? (
                      <Select
                        {...about}
                        key={`${name} ${own} ${now.typed.region}`}
                        choices={[{ value: "", label: words.choose }, ...choices]}
                        onChange={({ target }) => remember(target.value)}
                      />
                    ) : (
                      <Input
                        {...about}
                        key={`${name} ${own}`}
                        inputMode={inputMode}
                        ref={(node) => {
                          if (!node) return;
                          // Native change commits typing once and also fires for unfocused autofill.
                          const commit = () => remember(node.value);
                          node.addEventListener("change", commit);
                          return () => node.removeEventListener("change", commit);
                        }}
                      />
                    );
                  },
                )}
              </div>
              {way && <h2 className={`${heading} border-border border-t pt-5`}>{words.payment}</h2>}
              {way?.cash && (
                <fieldset className="m-0 grid gap-2 border-0 p-0">
                  <legend className="sr-only">{words.payment}</legend>
                  {(now.online ? ["online", "cash"] : ["cash"]).map((method) => (
                    <label key={method} className="flex min-h-11 items-center gap-3">
                      <input
                        type="radio"
                        name="payBy"
                        value={method}
                        checked={method === (cash ? "cash" : "online")}
                        onChange={() => {
                          accept(undefined);
                          setAtDoor(method === "cash");
                        }}
                        className="accent-primary size-4"
                      />
                      {method === "online" ? words.payNow : words.cash}
                      {method === "cash" && way.cash && way.cash.fee.minorUnits > 0 && (
                        <strong>+{way.cash.fee.text}</strong>
                      )}
                    </label>
                  ))}
                </fieldset>
              )}
              {now.lines.map(
                ({ title, options, waiting, comesOn }, index) =>
                  comesOn && (
                    <p className={notice} key={index}>
                      {[title, ...Object.values(options)].join(", ")} × {waiting}. {words.expected}{" "}
                      <Time value={comesOn} />.
                    </p>
                  ),
              )}
              {(form.refused || error) && (
                <p className={mistake} role="alert">
                  {form.refused?.message ?? words.offline}
                </p>
              )}
              {way && payment && (
                <>
                  <dl className="m-0" aria-live="polite">
                    <Row name={words.total} amount={payment.total.text} />
                    {balance && (
                      <Row name={way.collects ? words.pickup : words.ship} amount={balance.text} />
                    )}
                    {!cash && (
                      <Row
                        name={<strong>{words.today}</strong>}
                        amount={<strong>{deposit ? deposit.text : way.total.text}</strong>}
                      />
                    )}
                  </dl>
                  {now.requiresAcceptance && (
                    <label className="flex min-h-11 items-center gap-3">
                      <input
                        type="checkbox"
                        name={form.field("acceptedChanges").name}
                        checked={accepted === seen}
                        onChange={(event) => accept(event.target.checked ? seen : undefined)}
                        required
                      />
                      {words.accept(payment.total.text)}
                    </label>
                  )}
                  <button
                    disabled={
                      form.pending || !!error || (now.requiresAcceptance && accepted !== seen)
                    }
                    className={strong}
                    name={form.field("seen").name}
                    value={pressed?.seen ?? seen}
                    onPointerDown={rememberOffer}
                  >
                    {cash
                      ? words.orderFor(cash.total.text)
                      : deposit
                        ? words.payDeposit(deposit.text)
                        : way.total.minorUnits
                          ? words.pay(way.total.text)
                          : words.place}
                  </button>
                  {balance && <p className="m-0 text-sm">{words.balanceHelp(balance.text)}</p>}
                </>
              )}
            </>
          );
        }}
      </ActionForm>
    </div>
  );
}

interface Labelled {
  readonly label: string;
  readonly error?: string | undefined;
  /** Whether it has a row of its own. */
  readonly wide?: boolean | undefined;
}

const Around = ({
  id,
  label: name,
  error,
  wide = true,
  children,
}: Labelled & { readonly id: string | undefined; readonly children: ReactNode }) => (
  <div className={wide ? "col-span-2" : ""}>
    <label htmlFor={id} className={label}>
      {name}
    </label>
    {children}
    {error !== undefined && <p className={mistake}>{error}</p>}
  </div>
);

const Input = ({ label: name, error, wide, ...props }: Labelled & ComponentProps<"input">) => (
  <Around id={props.id} label={name} {...{ error, wide }}>
    <input {...props} className={control} />
  </Around>
);

const Select = ({
  label: name,
  error,
  wide,
  choices,
  ...props
}: Labelled & ComponentProps<"select"> & { readonly choices: OpenedCheckout["countries"] }) => (
  <Around id={props.id} label={name} {...{ error, wide }}>
    <select {...props} className={control}>
      {choices.map(({ value, label: text }) => (
        <option key={value} value={value}>
          {text}
        </option>
      ))}
    </select>
  </Around>
);
