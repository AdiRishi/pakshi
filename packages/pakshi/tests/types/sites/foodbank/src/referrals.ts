import { notFound } from "@tanstack/react-router";
import { action, field, query } from "pakshi";

import { site } from "./site";

export const listReferrals = query({
  signedIn: true,
  run: async ({ account }) => {
    const { items } = await site.data.referrals.list({
      orderBy: { createdAt: "desc" },
      limit: 100,
    });
    return { school: account.school, referrals: items };
  },
});

export const openReferral = query({
  signedIn: true,
  input: { id: field.text() },
  // Another school's referral is `null` here, whatever the ID in the address is.
  run: async ({ input }) => (await site.data.referrals.get(input)) ?? notFound(),
});

export const refer = action({
  signedIn: true,
  input: {
    family: field.text(),
    people: field.number({ min: 1, max: 20 }),
    needs: field.text({ optional: true, multiline: true }),
  },
  run: async ({ input }) => {
    const { id } = await site.data.referrals.create(input);
    return { id };
  },
});
