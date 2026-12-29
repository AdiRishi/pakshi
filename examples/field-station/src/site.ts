import { defineSite, field, records, single } from "pakshi";

import { bunksInStation, bunksPerStay } from "./station";

export const site = defineSite({
  name: "Cairn Field Station",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  email: { from: "station@cairn.example" },
  accounts: { join: "invited", required: ["name"] },
  pages: {
    afterSignIn: "/",
    look: { background: "#0e2a54", accent: "#ffd24a", text: "#f1f6fc" },
  },
  roles: { warden: { label: "Warden", can: ["stays.read"] } },
  studio: {
    byRole: {
      warden: { opensOn: { collection: "stays" }, menu: [{ collection: "stays" }] },
    },
  },
  data: {
    home: single({
      label: "Notes for volunteers",
      path: "/",
      fields: {
        notice: field.text({
          label: "Notice above the bunk chart",
          help: "Leave it empty when there is nothing special.",
          optional: true,
        }),
        wayIn: field.text({
          label: "Getting here",
          multiline: true,
          default: "Ask the station for the walk-in route before you travel.",
        }),
        bring: field.text({
          label: "What to bring",
          multiline: true,
          default: "Bring a sleeping bag, a head torch and food for your stay.",
        }),
        mornings: field.text({
          label: "The working day",
          multiline: true,
          default: "The warden shares out the day's work at breakfast.",
        }),
      },
    }),
    stays: records({
      label: "Stays",
      owned: true,
      whenAccountDeleted: "delete",
      staff: "read",
      fields: {
        volunteer: field.text({ label: "Lead volunteer" }),
        arrival: field.date({ label: "Arrival" }),
        departure: field.date({ label: "Departure" }),
        bunks: field.number({ label: "Bunks", min: 1, max: bunksPerStay }),
        status: field.select({ options: ["Booked", "Cancelled"], default: "Booked" }),
      },
      capacity: {
        max: bunksInStation,
        during: ["arrival", "departure"],
        counts: "bunks",
        where: { status: "Booked" },
      },
      indexes: ["arrival", "departure"],
      views: ["table", { calendar: ["arrival", "departure"] }],
    }),
  },
});
