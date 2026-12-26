import { field, query } from "pakshi";

import { site } from "../site";

/** `order` is what stands behind `?order=` in the address of your page. */
export const openOrder = query({
  input: { order: field.text() },
  run: ({ input }) => site.shop.orders.get({ link: input.order }),
});
