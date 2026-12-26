import { action, field, query } from "pakshi";

import { site } from "./site";

export const openAppeal = query(() => site.data.appeal.get());

export const donate = action({
  input: { gift: field.money({ currency: "GBP" }), monthly: field.boolean() },
  run: ({ input: { gift, monthly } }) =>
    site.payments.start({
      title: monthly ? "Monthly donation" : "Donation",
      amount: gift,
      ...(monthly && { every: "month" }),
      returnTo: "/thank-you",
      metadata: { kind: "donation" },
    }),
});
