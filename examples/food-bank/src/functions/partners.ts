import { redirect } from "@tanstack/react-router";
import { action, go, query } from "pakshi";

import { familyFields, tidyUp } from "../family";
import { findPartner, nameOf, onlyPartners } from "../server/people";
import { findDays, listSent, sendFamily } from "../server/referrals";
import { site } from "../site";

/** Where somebody lands after signing in. It returns only for those who may open nothing. */
export const openDesk = query({
  signedIn: true,
  run: async ({ account }) => {
    if (account.warehouse) throw redirect({ to: "/work" });
    if (await findPartner(account)) throw redirect({ to: "/partners" });
    const { phone } = await site.data.info.get();
    return { phone };
  },
});

export const openPartner = query({
  signedIn: true,
  run: async ({ account }) => {
    const { id, name } = await onlyPartners(account);
    return { partner: name, today: site.today(), sent: await listSent(id) };
  },
});

export const openReferral = query({
  signedIn: true,
  run: async ({ account }) => {
    await onlyPartners(account);
    return findDays();
  },
});

export const send = action({
  signedIn: true,
  input: familyFields,
  refusals: {
    not_a_partner: "You can’t send families at the moment. Please call us.",
    unreadable: "Please correct this and send it again.",
    other_day: "We can’t do that day. Please choose another one.",
    full: "The vans are full on that day. Please choose another one.",
    duplicate: "You have already sent this family for that day. It is in your list.",
  },
  run: async ({ input, account, refuse }) => {
    const partner = await findPartner(account);
    if (!partner) return refuse("not_a_partner");
    const { mistakes, ...tidy } = tidyUp(input);
    if (Object.keys(mistakes).length) return refuse("unreadable", mistakes);
    const { collections, deliveries } = await findDays();
    const offered = input.how === "delivery" ? deliveries.map(({ day }) => day) : collections;
    if (!offered.includes(input.day)) return refuse("other_day");
    await sendFamily(partner.id, nameOf(account), { ...input, ...tidy });
    return go("/partners");
  },
});
