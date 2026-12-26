import { field } from "pakshi";

import { readDinners } from "../caterer";
import { listSilent } from "../households";
import { site } from "../site";
import { barnHolds, seatsOnBus } from "../wedding";

site.studio.report("numbers", {
  label: "How many come",
  needs: "guests.read",
  columns: {
    what: field.text({ label: "What" }),
    yes: field.number({ label: "Yes" }),
    no: field.number({ label: "No", optional: true }),
    most: field.number({ label: "The most that fit", optional: true }),
  },
  async rows() {
    const { guests } = site.system.data;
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

site.studio.report("silent", {
  label: "Who hasn't answered",
  needs: "guests.read",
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

site.studio.report("dinners", {
  label: "For the caterer: dinners",
  needs: "guests.read",
  columns: { dinner: field.text({ label: "Dinner" }), count: field.number({ label: "How many" }) },
  rows: async () => (await readDinners()).dinners,
});

site.studio.report("allergies", {
  label: "For the caterer: allergies",
  needs: "guests.read",
  columns: {
    name: field.text({ label: "Name" }),
    table: field.text({ label: "Table" }),
    dinner: field.text({ label: "Dinner" }),
    allergies: field.text({ label: "Allergies" }),
  },
  rows: async () => (await readDinners()).allergies,
});
