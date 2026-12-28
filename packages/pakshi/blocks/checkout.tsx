import type { OpenedCheckout } from "pakshi";
import { ActionForm, Time, useQuery } from "pakshi/react";
import { useState, type ComponentProps, type ReactNode } from "react";

import { openCheckout, placeOrder } from "./checkout-actions";
import { control, label, link, mistake, notice, strong } from "./parts";

/** Write these in the language of your site. */
const words = {
  title: "Checkout",
  over: "This checkout isn't open any more",
  overWhy: "Go back to your basket and check out again.",
  nothing: "Nothing is left to order",
  nothingWhy: "Everything in your basket is sold out or gone. You haven't been charged.",
  order: "Your order",
  email: "Email address",
  emailHelp: "For your receipt, and to tell you when your order is on its way or ready.",
  name: "Name",
  phone: "Phone number",
  phoneHelp: "In case there is a problem with the delivery.",
  optional: (name: string) => `${name} (optional)`,
  country: "Country",
  choose: "Choose one",
  deliveryAsk: "How should it reach you?",
  free: "free",
  noDelivery: (things: readonly string[]) => ({
    say_where: "Write your address to see how your order can reach you.",
    not_taken: `We can't deliver this to you: ${new Intl.ListFormat("en").format(things)}. Take it out of your basket, or write to us.`,
    too_much:
      "Your order is too large for the ways that go there. Take something out, or write to us.",
    not_there: "We don't deliver to this address at the moment. Try another one, or write to us.",
    not_in_country:
      "We don't deliver to this country at the moment. Choose another one, or write to us.",
  }),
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
  offline: "We couldn't work out the price for this. Check your connection and choose again.",
};

/** `checkout` is what `openCheckout` gives, from the loader of your page. */
export function Checkout({ checkout }: { readonly checkout: OpenedCheckout | null }) {
  if (!checkout) return <Instead title={words.over} why={words.overWhy} />;
  if (!checkout.lines.length) return <Instead title={words.nothing} why={words.nothingWhy} />;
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
  const { data, pending, error } = useQuery(openCheckout, chosen);
  const now = data ?? first;
  const [delivery, setDelivery] = useState(first.deliveryId);
  const way =
    now.deliveries.find(({ id }) => id === delivery) ??
    now.deliveries.find(({ id }) => id === now.deliveryId);
  const [atDoor, setAtDoor] = useState(false);
  const cash = (atDoor || !now.online) && way?.cash;
  const payment = cash || way;
  const seen = payment?.seen;
  const [pressed, press] = useState<string>();
  // Leaving the last address field can change the quote before the click.
  const rememberOffer = () => press(seen);
  // Whoever could only collect it can write an address, and see whether somebody goes there.
  const hasAddress =
    (way && !way.collects) ||
    !!chosen.postcode ||
    (now.noDelivery !== null && now.noDelivery !== "not_in_country");
  return (
    <div
      data-block="checkout"
      className="grid max-w-5xl items-start gap-10 lg:grid-cols-5"
      onSubmit={() => press(undefined)}
    >
      <h1 className="m-0 text-3xl font-semibold lg:col-span-5">{words.title}</h1>
      <section
        className="grid gap-3 lg:order-last lg:col-span-2"
        aria-label={words.order}
        aria-busy={pending}
      >
        {now.changes.map((change) => (
          <output key={change} className={notice}>
            {change}
          </output>
        ))}
        {now.codeProblem !== null && <p className={notice}>{now.codeProblem}</p>}
        <dl className="divide-border border-border m-0 divide-y border-y">
          {now.lines.map(({ title, options, quantity, note, total }, index) => (
            <Row
              key={index}
              name={[title, ...Object.values(options)].join(", ")}
              help={[quantity > 1 && `× ${quantity}`, note].filter(Boolean).join(", ")}
              amount={total.text}
            />
          ))}
          {now.discount && (
            <Row name={words.discount(now.discount.code)} amount={`−${now.discount.amount.text}`} />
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
          {payment?.tax && <Row name="Included tax" amount={payment.tax.text} />}
          {payment && (
            <Row
              name={words.total}
              amount={<strong aria-live="polite">{payment.total.text}</strong>}
            />
          )}
        </dl>
      </section>
      <noscript className="lg:col-span-5">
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
        className="grid gap-8 lg:col-span-3"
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
          const input = (name: Exclude<keyof OpenedCheckout["typed"], "country">) => {
            const { defaultValue = now.typed[name], ...attributes } = form.field(name);
            return { ...attributes, defaultValue, error: form.errors[name] };
          };
          return (
            <>
              <div className="grid gap-4">
                <Input
                  {...input("email")}
                  label={words.email}
                  help={words.emailHelp}
                  type="email"
                  autoComplete="email"
                  required
                />
                <Input {...input("name")} label={words.name} autoComplete="name" required />
                <Input
                  {...input("phone")}
                  label={now.phoneRequired ? words.phone : words.optional(words.phone)}
                  help={words.phoneHelp}
                  type="tel"
                  autoComplete="tel"
                  required={now.phoneRequired}
                />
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
              {now.noDelivery && (
                <output className={notice}>
                  {now.taxProblem ??
                    now.carrierProblem ??
                    words.noDelivery(now.notTaken)[now.noDelivery]}
                </output>
              )}
              {way && (
                <fieldset className="m-0 grid gap-2 border-0 p-0">
                  <legend className={label}>{words.deliveryAsk}</legend>
                  {now.deliveries.map(({ id, name, help, price }) => (
                    <label key={id} className="flex min-h-11 items-start gap-3">
                      <input
                        type="radio"
                        name="delivery"
                        value={id}
                        checked={id === way.id}
                        onChange={() => setDelivery(id)}
                        className="mt-1 size-4"
                      />
                      <span>
                        {name}, <strong>{price.minorUnits ? price.text : words.free}</strong>
                        {help && <span className="block text-sm">{help}</span>}
                      </span>
                    </label>
                  ))}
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
              {way?.cash && (
                <fieldset className="m-0 grid gap-2 border-0 p-0">
                  <legend className={label}>{words.payment}</legend>
                  {now.online && (
                    <label className="flex min-h-11 items-center gap-3">
                      <input
                        type="radio"
                        name="payBy"
                        value="online"
                        checked={!cash}
                        onChange={() => setAtDoor(false)}
                        className="size-4"
                      />
                      {words.payNow}
                    </label>
                  )}
                  <label className="flex min-h-11 items-center gap-3">
                    <input
                      type="radio"
                      name="payBy"
                      value="cash"
                      checked={Boolean(cash)}
                      onChange={() => setAtDoor(true)}
                      className="size-4"
                    />
                    {words.cash}
                    {way.cash.fee.minorUnits > 0 && <strong>+{way.cash.fee.text}</strong>}
                  </label>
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
              {form.refused && (
                <p className={mistake} role="alert">
                  {form.refused.message}
                </p>
              )}
              {error && (
                <p className={mistake} role="alert">
                  {words.offline}
                </p>
              )}
              {way && (
                <button
                  disabled={form.pending}
                  className={strong}
                  name={form.field("seen").name}
                  value={pressed ?? seen}
                  onPointerDown={rememberOffer}
                >
                  {cash
                    ? words.orderFor(cash.total.text)
                    : way.total.minorUnits
                      ? words.pay(way.total.text)
                      : words.place}
                </button>
              )}
            </>
          );
        }}
      </ActionForm>
    </div>
  );
}

const Row = ({
  name,
  help = "",
  amount,
}: {
  readonly name: string;
  readonly help?: string | undefined;
  readonly amount: ReactNode;
}) => (
  <div className="flex justify-between gap-4 py-3">
    <dt className="min-w-0 wrap-anywhere">
      {name} {help && <span className="block text-sm">{help}</span>}
    </dt>
    <dd className="m-0 whitespace-nowrap tabular-nums">{amount}</dd>
  </div>
);

interface Labelled {
  readonly label: string;
  readonly help?: string | undefined;
  readonly error?: string | undefined;
  /** Whether it has a row of its own. */
  readonly wide?: boolean | undefined;
}

const Around = ({
  id,
  label: name,
  help,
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
    {help !== undefined && <p className="mt-1 mb-0 text-sm">{help}</p>}
  </div>
);

const Input = ({
  label: name,
  help,
  error,
  wide,
  ...props
}: Labelled & ComponentProps<"input">) => (
  <Around id={props.id} label={name} {...{ help, error, wide }}>
    <input {...props} className={control} />
  </Around>
);

const Select = ({
  label: name,
  help,
  error,
  wide,
  choices,
  ...props
}: Labelled & ComponentProps<"select"> & { readonly choices: OpenedCheckout["countries"] }) => (
  <Around id={props.id} label={name} {...{ help, error, wide }}>
    <select {...props} className={control}>
      {choices.map(({ value, label: text }) => (
        <option key={value} value={value}>
          {text}
        </option>
      ))}
    </select>
  </Around>
);
