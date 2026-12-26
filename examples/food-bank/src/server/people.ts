import { redirect } from "@tanstack/react-router";

import { site } from "../site";

/** The parts of an account that say who somebody is and what they may do. */
interface Colleague {
  name: string | null;
  email: string;
  warehouse: boolean;
  partnerId: string | null;
}

export const nameOf = ({ name, email }: Colleague) => name ?? email;

/** Whom somebody sends families for, until staff stop this partner. */
export async function findPartner({ partnerId }: Colleague) {
  const partner = partnerId ? await site.system.data.partners.get({ id: partnerId }) : null;
  return partner?.active ? partner : null;
}

/** Every page of the warehouse asks this first. The buttons on them ask for themselves. */
export function onlyVolunteers({ warehouse }: Colleague) {
  if (!warehouse) throw redirect({ to: "/desk" });
}

export async function onlyPartners(account: Colleague) {
  const partner = await findPartner(account);
  if (!partner) throw redirect({ to: "/desk" });
  return partner;
}
