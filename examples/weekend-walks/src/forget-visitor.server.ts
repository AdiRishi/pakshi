import type { Records } from "pakshi";

import type { bookings } from "./collections/bookings.ts";
import type { journals } from "./collections/journals.ts";

interface Data {
  readonly journals: Pick<Records<typeof journals>, "delete" | "list">;
  readonly bookings: Pick<Records<typeof bookings>, "list" | "update">;
}

export const deletedContact = "Deleted account";

/** Safe to repeat. The club still needs to know that a group is coming, but not who asked. */
export async function forgetVisitor(records: Data, visitor: string) {
  for (;;) {
    const { items } = await records.journals.list({ where: { listener: visitor }, limit: 100 });
    if (!items.length) break;
    for (const { id } of items) await records.journals.delete(id);
  }
  let cursor: string | undefined;
  do {
    const page = await records.bookings.list({ where: { requestedBy: visitor }, cursor });
    for (const { id } of page.items)
      await records.bookings.update(id, { changes: { contact: deletedContact } });
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
}
