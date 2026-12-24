import type { RecordOf, Records } from "pakshi";

import type { bookings } from "./collections/bookings.ts";
import { formatDay } from "./dates.ts";

type Fields = typeof bookings.fields;
type Bookings = Pick<Records<typeof bookings>, "update">;

const refuse = (message: string) => ({ status: "refused", message }) as const;
const name = (day: string) => formatDay(day, "en", { dateStyle: "full" });

/** The club only confirms a date the group offered, and only once. */
export async function confirmBooking(records: Bookings, booking: RecordOf<Fields>, day: string) {
  const { id, version, confirmedDate, requestedDates } = booking;
  if (confirmedDate) return refuse(`This booking is confirmed for ${name(confirmedDate)}.`);
  if (!requestedDates.includes(day))
    return refuse(`The group offered ${requestedDates.map(name).join(", ")}.`);
  const { status } = await records.update(id, {
    ifVersion: version,
    changes: { confirmedDate: day },
  });
  return status === "saved"
    ? ({ status: "done", message: `Confirmed for ${name(day)}.` } as const)
    : refuse("Someone else changed this booking. Reload it and check again.");
}
