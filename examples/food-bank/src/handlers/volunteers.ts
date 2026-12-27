import { attendance, markAttendance } from "@example/booking";

import { site } from "../site";

site.action("bookings", "attendance", {
  ...attendance,
  needs: ["bookings.read", "register.mark"],
  confirm: "Save this volunteer’s attendance for today?",
  run: (call) => markAttendance(site, site.system.data.bookings, call),
});

site.action("volunteers", "take-on", {
  label: "Take on, and send an invitation",
  needs: "volunteers.edit",
  confirm: "They can then see today's parcels and vans.",
  async run({ record: { name, email } }) {
    const account = await site.system.accounts.add({ name, email }, { invite: true });
    // Somebody who sends families for a partner has an account already.
    await site.system.accounts.update(account.id, { warehouse: true });
    return `${name} can sign in and open the warehouse.`;
  },
});
