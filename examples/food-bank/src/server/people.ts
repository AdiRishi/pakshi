import { redirect } from "@tanstack/react-router";

import { site } from "../site";

export async function findDesk() {
  const { name, email, warehouse, partnerId } = await site.accounts.require();
  const partner = partnerId ? await site.system.data.partners.get({ id: partnerId }) : null;
  return { who: name ?? email, warehouse, partner: partner?.active ? partner : null };
}

/** Every page and button of the warehouse asks this first. */
export async function requireVolunteer() {
  const { who, warehouse } = await findDesk();
  if (!warehouse) throw redirect({ to: "/desk" });
  return who;
}

export async function requirePartner() {
  const { who, partner } = await findDesk();
  if (!partner) throw redirect({ to: "/desk" });
  return { who, partner };
}
