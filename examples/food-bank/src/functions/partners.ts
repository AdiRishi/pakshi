import { redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";

import { familySchema } from "../family";
import { findDesk, requirePartner } from "../server/people";
import { findDays, listSent, sendFamily } from "../server/referrals";
import { site } from "../site";

/** Where somebody lands after signing in. It returns only for those who may open nothing. */
export const openDesk = createServerFn().handler(async () => {
  const { warehouse, partner } = await findDesk();
  if (warehouse) throw redirect({ to: "/work" });
  if (partner) throw redirect({ to: "/partners" });
  const { phone } = await site.data.info.get();
  return { phone };
});

export const openPartner = createServerFn().handler(async () => {
  const { partner } = await requirePartner();
  return { partner: partner.name, today: site.today(), sent: await listSent(partner.id) };
});

export const openReferral = createServerFn().handler(async () => {
  const { partner } = await requirePartner();
  return { partner: partner.name, ...(await findDays()) };
});

export const send = createServerFn({ method: "POST" })
  .validator(familySchema)
  .handler(async ({ data }) => {
    const { who, partner } = await requirePartner();
    const problem = await sendFamily(partner.id, who, data);
    if (problem) return problem;
    throw redirect({ to: "/partners" });
  });
