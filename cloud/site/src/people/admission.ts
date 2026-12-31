import { Refused } from "@repo/cloud-contract";
import type { BatchOf } from "pakshi";

import { noteIn } from "../deeds/note";
import { limitTo } from "../platform";
import { site } from "../site";
import { emailAdmission } from "./emails";
import { AdministratorNeeded, holds } from "./people";
import { block, endRemoval, findOwnRemoval, giveAway } from "./removal";
import { type By, save } from "./save";

interface Admission {
  readonly email: string;
  readonly isAdministrator: boolean;
}

/** Only an administrator can restore a removed account. Bootstrap uses the installation secret. */
export async function prepareAdmission(by: By | null, { email, isAdministrator }: Admission) {
  await limitTo(60, "invitation", "everybody");
  if (by && !(await holds(by.right))) throw new AdministratorNeeded();
  const removal = await findOwnRemoval(email);
  if (removal && !removal.blockedAt)
    throw new Refused({
      reason: "The removal is still in progress. Try again once the account is blocked.",
    });
  if (!removal) await giveAway(email);
  const returning = removal && (await block(removal.person));
  const known = await site.system.accounts.get({ email });
  if (by && known?.hasArrived && !isAdministrator)
    throw new Refused({ reason: `${email} can sign in already.` });
  const accountId = returning
    ? removal.person
    : (known ?? (await site.system.accounts.add({ email }, { isSomebodyElse: true }))).id;
  const administrator = await site.system.data.administrators.get({ accountId });
  const sender = by?.actor.email ?? null;
  const write = (data: BatchOf<typeof site.system>) => {
    if (isAdministrator && !administrator) {
      data.administrators.upsert({ accountId }, { since: site.now() });
      if (by) noteIn(data, by.actor, { what: "administrator.made", about: email });
    }
    if (!known?.hasArrived) {
      data.admissions.upsert({ accountId }, { at: site.now(), by: sender });
      if (by) noteIn(data, by.actor, { what: "person.invited", about: email });
    }
  };
  return { write, removal };
}

export async function admit(by: By, admission: Admission) {
  const { write, removal } = await prepareAdmission(by, admission);
  await save(by, write);
  if (removal) await endRemoval(removal);
  await emailAdmission({ ...admission, by: by.actor.email });
}

export async function inviteAgain(by: By, accountId: string) {
  const [account, admission, administrator] = await Promise.all([
    site.system.accounts.get({ id: accountId }),
    site.system.data.admissions.get({ accountId }),
    site.system.data.administrators.get({ accountId }),
  ]);
  if (!account || !admission)
    throw new Refused({ reason: "They have signed in already. Load the page again." });
  const { email } = account;
  await limitTo(5, "invitation", accountId);
  await save(by, (data) => {
    data.admissions.update(admission.id, { at: site.now(), by: by.actor.email });
    noteIn(data, by.actor, { what: "person.invited", about: email });
  });
  await emailAdmission({
    email,
    isAdministrator: administrator !== null,
    by: by.actor.email,
  });
}
