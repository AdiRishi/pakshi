import { field } from "pakshi";

import { listSilent, readGuests, sendLink } from "../households";
import { site } from "../site";
import { ages } from "../wedding";

site.studio.button("households", "add-guests", {
  label: "Add the people",
  needs: "households.edit",
  input: {
    people: field.list({
      label: "People",
      fields: {
        name: field.text({ label: "Name", maxLength: 80 }),
        age: field.select({ label: "Age", options: ages, default: "Adult" }),
      },
      min: 1,
      max: 20,
    }),
  },
  async run({ record, input }) {
    await site.system.batch((data) => {
      for (const { name, age } of input.people)
        data.guests.create({ householdId: record.id, name, age });
    });
    return `${record.name}: ${input.people.length} added.`;
  },
});

site.studio.button("households", "send-link", {
  label: "Send them their link",
  needs: "households.edit",
  when: { email: { not: null } },
  confirm: "They get the invitation email, also if they had it before.",
  async run({ record }) {
    await sendLink("invitation", record.id);
    return `The invitation is on its way to ${record.email}.`;
  },
});

site.studio.button("households", "seat", {
  label: "Put them at a table",
  needs: "households.edit",
  input: { tableId: field.reference({ to: "tables", label: "Which table?" }) },
  async run({ record, input }) {
    const coming = (await readGuests(record.id)).filter(({ wedding }) => wedding === "Yes");
    await site.system.batch((data) => {
      for (const { id } of coming) data.guests.update(id, input);
    });
    return `${coming.length} from ${record.name} sit there now.`;
  },
});

site.studio.button("home", "send-invitations", {
  label: "Send the invitations",
  needs: "home.edit",
  confirm: "Every household that has an email address and no invitation yet gets its link.",
  async run() {
    let sent = 0;
    const empty = [];
    for await (const { id, name } of site.system.data.households.all({
      where: { invitedAt: null, email: { not: null } },
    })) {
      if ((await site.system.data.guests.count({ where: { householdId: id } })) === 0) {
        empty.push(name);
        continue;
      }
      await sendLink("invitation", id, `invitation:${id}`);
      sent += 1;
    }
    return empty.length
      ? `Invitations sent: ${sent}. Add the people first for: ${empty.join(", ")}.`
      : `Invitations sent: ${sent}.`;
  },
});

site.job("remind-once", {
  cron: "0 10 * * *",
  async run() {
    const { replyUntil } = await site.system.data.details.get();
    if (site.today({ days: 7 }) !== replyUntil) return;
    for (const { household } of await listSilent())
      if (household.invitedAt) await sendLink("reminder", household.id, `reminder:${household.id}`);
  },
});
