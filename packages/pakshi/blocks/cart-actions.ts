import { action, field, query } from "pakshi";

import { site } from "../site";

export const openCart = query(() => site.shop.cart.get());

const revision = field.text();

export const setQuantity = action({
  input: { revision, line: field.text(), quantity: field.number({ min: 0 }) },
  run: ({ input }) => site.shop.cart.set(input.line, input.quantity, { revision: input.revision }),
});

export const restoreItem = action({
  input: { variant: field.text(), note: field.text({ optional: true }) },
  run: ({ input }) => site.shop.cart.add(input.variant, 1, input.note ? { note: input.note } : {}),
});

export const applyCode = action({
  input: { revision, code: field.text({ optional: true }) },
  run: ({ input }) => site.shop.cart.applyCode(input.code ?? "", { revision: input.revision }),
});

export const startCheckout = action({
  input: { revision },
  run: ({ input }) => site.shop.checkout.start(input),
});
