import { action } from "pakshi";

import { clubPrice, site } from "./site";

export const joinClub = action({
  signedIn: true,
  run: ({ account }) =>
    site.payments.start({
      title: "Supper Club",
      amount: clubPrice,
      every: "year",
      opens: { recipes: "all" },
      buyer: { email: account.email },
      returnTo: "/recipes",
    }),
});
