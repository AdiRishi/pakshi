import { attendance, markAttendance, today } from "@example/booking";

import { site } from "../site";

site.action("bookings", "attendance", {
  ...attendance,
  needs: ["bookings.read", "register.mark"],
  confirm: "Save this volunteer’s attendance for today?",
  run: (call) => markAttendance(site, site.system.data.bookings, call),
});

site.action("bookings", "release", {
  label: "Release this place",
  needs: ["bookings.read", "register.release"],
  when: { present: false },
  confirm: "Cancel this booking so another volunteer can take the place?",
  async run({ record, refuse }) {
    const { gte, lt } = today(site);
    if (record.starts < gte || record.starts >= lt)
      return refuse("Choose a booking from today’s register.");
    await site.system.data.bookings.delete(record.id, { if: { version: record.version } });
    return "The place is available again.";
  },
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
