import type { BatchOf, RecordOf } from "pakshi";

import { ignore } from "../data/refusals";
import { foundIn, openPlatform } from "../platform";
import { site } from "../site";

type Cleanup = Pick<
  RecordOf<typeof site.system.data.accessCleanups>,
  "id" | "organizationId" | "projectId" | "holder"
>;

/**
 * Ends the keys that a grant or a membership has given out for a project's data. Call `save` in the
 * batch that deletes the right, so that a job can go on if `close` fails or never runs.
 */
export function endDoors(ended: Omit<Cleanup, "id">) {
  const id = crypto.randomUUID();
  return {
    save: (data: BatchOf<typeof site.system>) => data.accessCleanups.create(ended, { id }),
    close: () => finishCleanup({ id, ...ended }),
  };
}

async function finishCleanup({ id, organizationId, projectId, holder }: Cleanup) {
  try {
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
    await site.system.data.accessCleanups.delete(id, { forever: true }).catch(ignore("not_found"));
  } catch (error) {
    console.error("Could not finish withdrawing access to data. Cleanup will retry.", error);
  }
}

export async function finishAccessCleanups() {
  for await (const cleanup of site.system.data.accessCleanups.all()) await finishCleanup(cleanup);
}
