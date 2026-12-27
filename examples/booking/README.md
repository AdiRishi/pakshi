# Group bookings

A Pakshi site can take payment for a class or let a volunteer reserve a shift for free. In both cases, one owned record takes one place at a specific time and carries the attendance mark.

Run `pnpm --filter @example/booking compile` before building a consumer. To install elsewhere, run `pnpm pack` in this directory and install the archive alongside `pakshi`.

## Choose who can book

The [singing school](../singing-school/src/site.ts) adds a class reference and a time zone to the shared fields. Its unique key includes the singer's name so a parent can book for two children. The [timetable](../singing-school/src/timetable.ts) checks the date, takes payment and spends a member's allowance. A refund can remove the same booking that the register reads.

The [food bank](../food-bank/src/functions/work.ts) lets warehouse volunteers book one place each on a shift. Its unique key leaves out the name. The [coordinator](../food-bank/src/handlers/volunteers.ts) uses the built-in bookings list, so `bookings.read` replaces the school's separate register permission.

Use `records` in the site's own data so `payments.start({ creates })` can create the booking. A separate extension's data belongs to that extension. The site supplies the reference that holds the capacity and decides which bookings count as duplicates.

## Take attendance

Add `bookingPermissions` to the site's permissions. Grant `register.read` to readers. Give those who take attendance `register.mark` too and let them read the booking collection so Studio can show the confirmation.

Use `today(site)` as a filter on `starts`. The day begins and ends at local midnight. Spread `attendance` into a record action, check site rules such as cancelled classes, then call `markAttendance(site, site.system.data.bookings, call)`. Studio checks the booking version. The update requires that version to stay current while the handler checks the booking.
