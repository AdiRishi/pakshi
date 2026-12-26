import { listAllAdmins } from "../people/members";
import { openPlatform } from "../platform";
import { noOffer } from "../projects/transfer";
import { site } from "../site";
import { say } from "../words";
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
    if (record) data.lastTime.update(only, { time });
    else data.lastTime.create({ time }, { id: only });
  });
  await platform.noteTime(time);
  if (!wasRestored) return;
  await endOffers();
  await markDifferences();
}

/** Somebody can have taken one back since, or have taken the project over. */
async function endOffers() {
  const offered = { offeredTo: { not: null } };
  for await (const { id } of site.system.data.projects.all({ where: offered }))
    await site.system.data.projects.update(id, noOffer);
}

/** Tells every admin what they have to look at again. It is safe to repeat. */
export async function tellAdmins({
  id,
  from,
  until,
}: {
  readonly id: string;
  readonly from: Date | null;
  readonly until: Date;
}) {
  const emails = await listAllAdmins();
  const day = from ? `as it was on ${say(from)}` : "without its earlier records";
  for (const to of emails)
    await site.system.email.send({
      to,
      subject: "Look at your people and your deploy keys on Pakshi Cloud",
      text: `We had to bring Pakshi Cloud back from a backup, so it is ${day}. Your websites and their data weren't touched.\n\nWhatever somebody changed on Pakshi Cloud itself between then and ${say(until)} is gone. So people whom you removed can be in your organization again, and deploy keys that you ended can work again. Whoever you invited, and each deploy key and domain that you added, may be missing. A project that you handed over is in your organization again, although it belongs to somebody else. Hand it over to them again. Offers that nobody had taken have ended.\n\nPlease look at your organization, and at the people, keys and domains of each project:\n\n${site.url("/projects")}\n\nIf \`npx pakshi\` says that a computer isn't connected, run \`npx pakshi login\` there again.`,
      once: `restored:${id}:${to}`,
    });
  await site.system.data.restores.update(id, { toldAt: site.now() });
  return emails.length;
}
