import type { Records } from "pakshi";

import type { bookings } from "./collections/bookings.ts";
import type { journals } from "./collections/journals.ts";

interface Data {
  readonly journals: Pick<Records<typeof journals>, "all" | "delete">;
  readonly bookings: Pick<Records<typeof bookings>, "all" | "update">;
}

function check(record: string, status: string, done: string) {
  // Someone else may have deleted it already.
  if (status !== done && status !== "missing")
    throw new Error(`Could not remove the visitor from ${record}: ${status}`);
}

export const deletedContact = "Deleted account";

/** Safe to repeat. The club still needs to know that a group is coming, but not who asked. */
export async function forgetVisitor(records: Data, visitor: string) {
  for await (const { id } of records.journals.all({ where: { listener: visitor } }))
    check(`journal ${id}`, (await records.journals.delete(id)).status, "deleted");
  for await (const { id } of records.bookings.all({ where: { requestedBy: visitor } })) {
    const { status } = await records.bookings.update(id, { changes: { contact: deletedContact } });
    check(`booking ${id}`, status, "saved");
  }
}
