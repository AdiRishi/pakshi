import { minute } from "@repo/definition/time";

import { ignore } from "../data/refusals";
import { listAllOwners } from "../people/members";
import { openPlatform } from "../platform";
import { inventoryChanged } from "../projects/admission";
import { noOffer } from "../projects/transfer";
import { say } from "../say";
import { site } from "../site";
import { markDifferences } from "./reconcile";

const only = "only";

/**
 * Finds out that this site was brought back from a backup. Its records and the bucket of the platform
 * have the same time, and the records had it first. So an earlier one there is from before.
 */
export async function lookForRestore() {
  const platform = openPlatform();
  const [record, last] = await Promise.all([
    site.system.data.lastTime.get({ id: only }),
    platform.lastTime(),
  ]);
  const time = site.now();
  const wasRestored = last !== null && (record === null || record.time < last);
  await site.system.batch((data) => {
    if (wasRestored) data.restores.create({ from: record?.time ?? null, until: last });
    if (record) data.lastTime.update(only, { time }, { if: { version: record.version } });
    else data.lastTime.create({ time }, { id: only });
  });
  await platform.noteTime(time);

  const { restores } = site.system.data;
  const pending = await restores.all({
    where: { comparedAt: null },
    orderBy: { createdAt: "asc" },
  });
  const latest = pending.at(-1);
  if (!latest || (latest.retryAt && time < latest.retryAt)) return;

  await endOffers(latest.createdAt);
  // A failed job retries independently of the next minute's clock check.
  await restores.update(
    latest.id,
    { retryAt: new Date(time.getTime() + 5 * minute) },
    { if: { version: latest.version } },
  );
  await markDifferences();
  const comparedAt = site.now();
  for (const { id } of pending) await restores.update(id, { comparedAt, retryAt: null });
}

/** An owner can replace an offer while recovery is interrupted or while we read it. */
async function endOffers(before: Date) {
  for await (const { id, offer } of site.system.data.projects.all({
    where: { offeredToId: { not: null } },
    include: { offer: true },
  })) {
    if (!offer || offer.createdAt >= before) continue;
    await site.system
      .batch((data) => {
        inventoryChanged(data);
        data.projects.update(id, noOffer, { if: { offerId: offer.id } });
      })
      .catch(ignore("condition"));
  }
}

/** Tells every owner what they have to look at again. It is safe to repeat. */
export async function tellOwners({
  id,
  from,
  until,
}: {
  readonly id: string;
  readonly from: Date | null;
  readonly until: Date;
}) {
  const emails = await listAllOwners();
  const day = from ? `as it was on ${say(from)}` : "without its earlier records";
  for (const to of emails)
    await site.system.email.send({
      to,
      subject: "Look at your people and your deploy keys on Pakshi",
      text: `We had to bring this installation of Pakshi back from a backup, so it is ${day}. Your websites and their data weren't touched.\n\nWhatever somebody changed on Pakshi itself between then and ${say(until)} is gone. So people who were removed can be here again, and deploy keys that somebody ended can work again. Whoever came since, and each deploy key and domain that you added, may be missing. Any sites transferred since the backup belong to their previous organizations again.\n\nCheck your organization memberships and the keys and domains of each website:\n\n${site.url("/sites")}\n\nIf \`npx pakshi\` says that a computer isn't connected, copy the login command from your account page and run it there again.`,
      once: `restored:${id}:${to}`,
    });
  await site.system.data.restores.update(id, { toldAt: site.now() });
  return emails.length;
}
