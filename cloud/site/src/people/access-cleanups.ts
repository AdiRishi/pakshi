import type { BatchOf, RecordOf } from "pakshi";

import { ignore } from "../data/refusals";
import { foundIn, openPlatform } from "../platform";
import { closePreviews } from "../projects/previews";
import { site } from "../site";

type Cleanup = RecordOf<typeof site.system.data.accessCleanups>;
type Ended = Pick<Cleanup, "organizationId" | "projectId" | "holder">;

/**
 * Ends the keys that a grant or a membership has given out for a project's data. With a membership, the
 * previews of its organization end too. Call `save` in the batch that deletes the right, so that a job
 * can go on if `finish` fails or never runs.
 */
export function planCleanup(ended: Ended) {
  const id = crypto.randomUUID();
  return {
    save: (data: BatchOf<typeof site.system>) => data.accessCleanups.create(ended, { id }),
    finish: () => finishCleanup(id),
  };
}

async function closeDoors({ organizationId, projectId, holder }: Ended) {
  const failures: unknown[] = [];
  // A transfer closes the doors of a project that has moved since.
  const where = { organizationId, ...(projectId && { id: projectId }) };
  for await (const { id, name } of site.system.data.projects.all({ where })) {
    try {
      foundIn(await openPlatform().closeDoors({ id, name }, holder));
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length) throw new AggregateError(failures, "Some keys may still work.");
}

async function finishCleanup(id: string) {
  try {
    const cleanup = await site.system.data.accessCleanups.get({ id });
    if (!cleanup) return;
    const { organizationId, projectId, createdAt } = cleanup;
    const results = await Promise.allSettled([
      closeDoors(cleanup),
      // A later attempt leaves the previews that came after the removal.
      projectId === null && closePreviews([organizationId], createdAt),
    ]);
    const failures = results.flatMap((one) => (one.status === "rejected" ? [one.reason] : []));
    if (failures.length) throw new AggregateError(failures, "Some access may still be open.");
    await site.system.data.accessCleanups.delete(id, { forever: true }).catch(ignore("not_found"));
  } catch (error) {
    console.error("Could not finish withdrawing access. Cleanup will retry.", error);
  }
}

export async function finishAccessCleanups() {
  const pending = await Array.fromAsync(site.system.data.accessCleanups.all());
  await Promise.all(pending.map(({ id }) => finishCleanup(id)));
}
