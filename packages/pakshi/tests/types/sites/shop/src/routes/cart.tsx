import { createFileRoute } from "@tanstack/react-router";
import { ActionForm, Time, useAction } from "pakshi/react";

import { applyCode, checkout, openCart, setQuantity } from "../shop";

export const Route = createFileRoute("/cart")({ loader: () => openCart(), component: CartPage });

function CartPage() {
  const cart = Route.useLoaderData();
  const changing = useAction(setQuantity);
  const paying = useAction(checkout);
  if (!cart.count) return <p>Your cart is empty.</p>;
  return (
    <main>
      {cart.problems.length > 0 && <p role="alert">{cart.problems.join(" ")}</p>}
      {cart.lines.map((line) => (
        <p key={line.id}>
          {line.title} {Object.values(line.options).join(", ")}
          <input
            type="number"
            min={0}
            aria-label="Quantity"
            value={line.quantity}
            onChange={({ target }) =>
              changing.run({ lineId: line.id, quantity: target.valueAsNumber || 0 })
            }
          />
          {line.comesOn && (
            <>
              {" "}
              Expected in stock on <Time value={line.comesOn} />.
            </>
          )}
          {line.total.text}
        </p>
      ))}
      <ActionForm action={applyCode}>
        {(form) => (
          <>
            <input {...form.field("code")} aria-label="Discount code" />
            <button disabled={form.pending}>Use code</button>
          </>
        )}
      </ActionForm>
      {cart.discount && <p>Discount: {cart.discount.amount.text}</p>}
      <p>{cart.total.text}, and delivery</p>
      <button disabled={paying.pending} onClick={() => paying.run()}>
        Check out
      </button>
    </main>
  );
}
