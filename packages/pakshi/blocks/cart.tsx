import type { Cart as Bag } from "pakshi";
import { ActionForm, Time, useAction } from "pakshi/react";
import { useState } from "react";

import { applyCode, restoreItem, setQuantity, startCheckout } from "./cart-actions";
import { control, label, link, mistake, plain, quiet, strong } from "./parts";
import { heading, purchase, Row, side } from "./purchase";

/** Write these in the language of your site. */
const words = {
  title: "Your bag",
  empty: "Your bag is empty",
  count: (n: number) => (n === 1 ? "1 item" : `${n} items`),
  less: (name: string) => `Remove one ${name}`,
  more: (name: string) => `Add one ${name}`,
  undo: (name: string) => `Undo removal of ${name}`,
  expected: "Expected in stock on",
  subtotal: "Before delivery",
  summary: "Summary",
  checkout: "Guest checkout",
  guest: "No account needed.",
  shop: "Keep shopping",
  code: "Discount code",
  apply: "Apply",
  remove: "Remove code",
};

type Line = Bag["lines"][number];
const nameOf = (line: Line) =>
  [line.title, ...Object.values(line.options), line.note].filter(Boolean).join(", ");

/** Pass the result of openCart() from your page loader. */
export function Cart({ cart }: { readonly cart: Bag }) {
  const { lines, count, discount, problems, revision, total } = cart;
  const edit = useAction(setQuantity);
  const undo = useAction(restoreItem);
  const [removed, setRemoved] = useState<Line>();
  const busy = edit.pending || undo.pending;
  const ready = count > 0 && !problems.length;
  const change = async (line: Line, quantity: number) => {
    const result = await edit.run({ revision, line: line.id, quantity });
    if (result.ok && !quantity) setRemoved(line);
  };
  const restore = async (line: Line) => {
    const result = await undo.run({ variant: line.variantId, note: line.note });
    if (result.ok) setRemoved(undefined);
  };

  return (
    <div data-block="cart" className={purchase}>
      <div className="grid min-w-0 gap-3">
        <h1 className="m-0 text-3xl font-semibold">{count ? words.title : words.empty}</h1>
        <div aria-live="polite">{count > 0 && words.count(count)}</div>
        {removed && (
          <button type="button" className={plain} disabled={busy} onClick={() => restore(removed)}>
            {words.undo(nameOf(removed))}
          </button>
        )}
        {(edit.refused || undo.refused) && (
          <p className={mistake} role="alert">
            {edit.refused?.message ?? undo.refused?.message}
          </p>
        )}
        <div className="divide-border divide-y" aria-busy={busy}>
          {lines.map((line) => (
            <div key={line.id} className="flex flex-wrap items-center gap-3 py-3">
              {line.image && (
                <img className="size-14 rounded-lg object-cover" src={line.image.url} alt="" />
              )}
              <div className="min-w-28 flex-1">
                <strong>{line.title}</strong>
                <div className="text-sm">{Object.values(line.options).join(", ")}</div>
                {line.note && <div>{line.note}</div>}
                {line.comesOn && (
                  <div>
                    {words.expected} <Time value={line.comesOn} />
                  </div>
                )}
              </div>
              <div className="border-input flex items-center rounded-lg border">
                <button
                  type="button"
                  className="size-11 border-0 bg-transparent text-lg text-inherit"
                  aria-label={words.less(nameOf(line))}
                  disabled={busy}
                  onClick={() => change(line, line.quantity - 1)}
                >
                  −
                </button>
                <span className="tabular-nums">{line.quantity}</span>
                <button
                  type="button"
                  className="size-11 border-0 bg-transparent text-lg text-inherit"
                  aria-label={words.more(nameOf(line))}
                  disabled={busy}
                  onClick={() => change(line, line.quantity + 1)}
                >
                  +
                </button>
              </div>
              {ready && (
                <strong className="ms-auto min-w-16 text-end tabular-nums">
                  {line.total.text}
                </strong>
              )}
            </div>
          ))}
        </div>
        <a className={link} href="/">
          {words.shop}
        </a>
      </div>
      {count > 0 && (
        <section className={side}>
          <h2 className={heading}>{words.summary}</h2>
          {problems.map((problem, index) => (
            <p className={mistake} role="alert" key={index}>
              {problem}
            </p>
          ))}
          <ActionForm action={applyCode} values={{ revision }}>
            {(form) => (
              <>
                <label className={label} htmlFor={form.field("code").id}>
                  {words.code}
                </label>
                <div className="flex items-center gap-2">
                  <input className={`${control} min-w-0`} {...form.field("code")} />
                  <button className={`${quiet} shrink-0`} disabled={form.pending || busy}>
                    {words.apply}
                  </button>
                </div>
                {form.refused && (
                  <p className={mistake} role="alert">
                    {form.refused.message}
                  </p>
                )}
              </>
            )}
          </ActionForm>
          {(discount || problems.length > 0) && (
            <ActionForm action={applyCode} values={{ revision, code: "" }}>
              {(form) => (
                <>
                  <button className={plain} disabled={form.pending || busy}>
                    {words.remove}
                  </button>
                  {form.refused && (
                    <p className={mistake} role="alert">
                      {form.refused.message}
                    </p>
                  )}
                </>
              )}
            </ActionForm>
          )}
          {ready && (
            <dl className="m-0">
              {discount && <Row name={discount.code} amount={`−${discount.amount.text}`} />}
              <Row name={words.subtotal} amount={<strong>{total.text}</strong>} />
            </dl>
          )}
          <ActionForm action={startCheckout} values={{ revision }}>
            {(form) => (
              <>
                <button className={`${strong} w-full`} disabled={!ready || busy || form.pending}>
                  {words.checkout}
                </button>
                {form.refused && (
                  <p className={mistake} role="alert">
                    {form.refused.message}
                  </p>
                )}
              </>
            )}
          </ActionForm>
          <p className="m-0 text-sm">{words.guest}</p>
        </section>
      )}
    </div>
  );
}
