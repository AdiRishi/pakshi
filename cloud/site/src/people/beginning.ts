import { hashOf } from "@repo/cloud-contract";
import { refused } from "pakshi";

import { site } from "../site";
import { prepareAdmission } from "./admission";
import { listAdministrators } from "./members";
import { endRemoval } from "./removal";

const only = "only";

/**
 * Recovery adds a new ID after the address so it can restore a former administrator without
 * undoing a later removal.
 */
export async function begin() {
  const named = site.secrets.ADMINISTRATOR.trim().toLowerCase();
  const { beginnings } = site.system.data;
  const done = await beginnings.get({ id: only }, { include: { removal: true } });
  if (done?.removal) await endRemoval(done.removal);
  if (done?.administrator === named) return;
  const [email = ""] = named.split("\n");
  const { write, removal } = await prepareAdmission(null, { email, isAdministrator: true });
  const recipients = [...new Set([email, ...(await listAdministrators())])].map((email) => ({
    email,
  }));
  const noticeId = hashOf(named);
  try {
    await site.system.batch((data, { emit }) => {
      const appointment = { administrator: named, removalId: removal?.id ?? null };
      if (done)
        data.beginnings.update(only, appointment, { if: { administrator: done.administrator } });
      else data.beginnings.create(appointment, { id: only });
      write(data);
      data.administratorNotices.create({ email, recipients }, { id: noticeId });
      emit("administrator.appointed", { noticeId });
    });
  } catch (error) {
    // The first page and the scheduled job can attempt the same appointment.
    if (!refused(error, "duplicate", "condition", "not_found")) throw error;
    const current = await beginnings.get({ id: only });
    if (current?.administrator === done?.administrator) throw error;
    if (!removal || current?.administrator !== named) return;
    // Preparing this admission may have blocked the account again after the other one finished.
    const latest = await site.system.data.removals.get({ person: removal.person });
    if (latest && latest.id !== current.removalId) return;
  }
  if (removal) await endRemoval(removal);
}
