import { redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";

import { clubPrice, site } from "./site";

export const joinClub = createServerFn({ method: "POST" }).handler(async () => {
  const { email } = await site.accounts.require();
  const { url } = await site.payments.start({
    title: "Supper Club",
    amount: clubPrice,
    every: "year",
    opens: { recipes: "all" },
    buyer: { email },
    returnTo: "/recipes",
  });
  throw redirect({ href: url });
});
