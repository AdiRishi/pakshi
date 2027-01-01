import { day } from "@repo/definition/time";
import type { RecordOf } from "pakshi";

import { ignore } from "../data/refusals";
import { listAdministrators, listOwners } from "../people/members";
import { site } from "../site";

export type Claim = RecordOf<typeof site.system.data.studioClaims>;

export async function recipients(organizationId: string, addresses: readonly string[]) {
  const [owners, operators] = await Promise.all([listOwners(organizationId), listAdministrators()]);
  return [...new Set([...addresses, ...owners, ...operators])].map((email) => ({ email }));
}

/** Queue acceptance doesn't prove receipt. Every case needs independent confirmation after the wait. */
export async function notify(claim: Claim) {
  const { id, name, email, pending, state } = claim;
  if (!pending?.length || state === "frozen" || state === "cancelled") return;
  const done = state === "completed";
  const subject = done
    ? `Studio ownership changed on ${name}`
    : `Request to change Studio ownership on ${name}`;
  const explanation = done
    ? `${email} is now a Studio owner. Report any problem to the installation administrator immediately.`
    : `An organization owner asked to make ${email} a Studio owner. The 24-hour wait starts after the first attempt to notify owners. To stop the change, object now in Studio under Team or give your installation administrator the case number.`;
  const failed = [];
  for (const contact of pending) {
    try {
      await site.system.email.send({
        to: contact.email,
        once: `succession:${id}:${done ? "done" : "request"}:${contact.email}`,
        subject,
        text: `${subject}\n\n${explanation}\n\nCase ${id} on ${site.url("/")}`,
      });
    } catch {
      failed.push(contact);
    }
  }
  const first = claim.state === "opening";
  if (!first && failed.length === pending.length && claim.failed >= failed.length) return;
  await site.system.data.studioClaims
    .update(claim, {
      needsNotice: failed.length > 0,
      pending: failed.length ? failed : null,
      failed: Math.max(claim.failed, failed.length),
      ...(first && {
        deadline: new Date(site.now().getTime() + day),
        state: "waiting" as const,
      }),
    })
    .catch(ignore("condition"));
}
