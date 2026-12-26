import { notFound } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { site } from "./site";

export const listReferrals = createServerFn().handler(async () => {
  const { school } = await site.accounts.require();
  const { items } = await site.data.referrals.mine.list({
    orderBy: { createdAt: "desc" },
    limit: 100,
  });
  return { school, referrals: items };
});

export const openReferral = createServerFn()
  .validator(z.object({ id: z.string() }))
  .handler(async ({ data }) => {
    // Another school's referral is `null` here, whatever the ID in the address is.
    const referral = await site.data.referrals.mine.get({ id: data.id });
    if (!referral) throw notFound();
    return referral;
  });

export const refer = createServerFn({ method: "POST" })
  .validator(
    z.object({
      family: z.string().trim().min(1),
      people: z.number(),
      needs: z.string().nullable(),
    }),
  )
  .handler(async ({ data }) => {
    const { id } = await site.data.referrals.mine.create(data);
    return { id };
  });
