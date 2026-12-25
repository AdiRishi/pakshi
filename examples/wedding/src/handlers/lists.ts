import { field } from "pakshi";

import { readDinners } from "../caterer";
import { listSilent } from "../households";
import { site } from "../site";
import { barnHolds, seatsOnBus } from "../wedding";

site.report("numbers", {
  label: "How many come",
  columns: {
    what: field.text({ label: "What" }),
    yes: field.number({ label: "Yes" }),
    no: field.number({ label: "No", optional: true }),
    most: field.number({ label: "The most that fit", optional: true }),
  },
  async rows() {
    const { guests } = site.data;
    const [mehndi, noMehndi, wedding, noWedding, walk, noWalk, bus] = await Promise.all([
      guests.count({ where: { mehndi: "Yes" } }),
      guests.count({ where: { mehndi: "No" } }),
      guests.count({ where: { wedding: "Yes" } }),
      guests.count({ where: { wedding: "No" } }),
      guests.count({ where: { walk: "Yes" } }),
      guests.count({ where: { walk: "No" } }),
      guests.count({ where: { bus: true } }),
    ]);
    return [
      { what: "Mehndi", yes: mehndi, no: noMehndi },
      { what: "Ceremony and dinner", yes: wedding, no: noWedding, most: barnHolds },
      { what: "Walk", yes: walk, no: noWalk },
      { what: "Bus", yes: bus, most: seatsOnBus },
    ];
  },
});

site.report("silent", {
  label: "Who hasn't answered",
  help: "Households in which somebody hasn't said yes or no to everything that they are invited to.",
  columns: {
    household: field.text({ label: "Household" }),
    names: field.text({ label: "Still to answer" }),
    email: field.text({ label: "Email", optional: true }),
    invitedAt: field.datetime({ label: "Invitation sent", optional: true }),
  },
  async rows() {
    return (await listSilent()).map(({ household: { name, email, invitedAt }, names }) => ({
      household: name,
      names: names.join(", "),
      email,
      invitedAt,
    }));
  },
});

site.report("dinners", {
  label: "For the caterer: dinners",
  columns: { dinner: field.text({ label: "Dinner" }), count: field.number({ label: "How many" }) },
  rows: async () => (await readDinners()).dinners,
});

site.report("allergies", {
  label: "For the caterer: allergies",
  columns: {
    name: field.text({ label: "Name" }),
    table: field.text({ label: "Table" }),
    dinner: field.text({ label: "Dinner" }),
    allergies: field.text({ label: "Allergies" }),
  },
  rows: async () => (await readDinners()).allergies,
});

site.job("list-for-caterer", {
  cron: "0 8 10 5 *",
  async run() {
    const { dinners, allergies } = await readDinners();
    await site.email.send({
      to: "staff",
      subject: "The list for the caterer",
      text: [
        "Today the caterer wants this list. Forward it, or copy it from Reports in Studio.",
        ...dinners.map(({ dinner, count }) => `${dinner}: ${count}`),
        "Allergies:",
        ...allergies.map(({ name, table, dinner, allergies: what }) =>
          [name, table, dinner, what].join(", "),
        ),
      ].join("\n\n"),
      once: "list-for-caterer",
    });
  },
});
