import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { startTransition, useState } from "react";
import { z } from "zod";

import { applyCode, checkout, openCart, setQuantity } from "../shop";

export const Route = createFileRoute("/cart")({ loader: () => openCart(), component: CartPage });

function CartPage() {
  const loaded = Route.useLoaderData();
  const goToCheckout = useServerFn(checkout);
  const [cart, setCart] = useState(loaded);
  if (!cart.count) return <p>Your cart is empty.</p>;
  return (
    <main>
      {cart.lines.map((line) => (
        <p key={line.id}>
          {line.title} {Object.values(line.options).join(", ")}
          <input
            type="number"
            min={0}
            aria-label="Quantity"
            value={line.quantity}
            onChange={({ target }) =>
              startTransition(async () =>
                setCart(
                  await setQuantity({
                    data: { lineId: line.id, quantity: target.valueAsNumber || 0 },
                  }),
                ),
              )
            }
          />
          {line.total.text} {line.problem}
        </p>
      ))}
      <form
        action={async (form: FormData) =>
          setCart(await applyCode({ data: { code: z.string().parse(form.get("code")) } }))
        }
      >
        <input name="code" aria-label="Discount code" />
        <button>Use code</button> {cart.codeProblem}
      </form>
      {cart.discount && <p>Discount: {cart.discount.amount.text}</p>}
      <p>{cart.total.text}, and delivery</p>
      <form action={() => goToCheckout()}>
        <button>Check out</button>
      </form>
    </main>
  );
}
