import { content, defineSite, field } from "pakshi";

import { days, halls } from "./festival";

export const site = defineSite({
  name: "Scree Mountain Film Festival",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  data: {
    films: content({
      label: "Films",
      fields: {
        title: field.text(),
        director: field.text(),
        minutes: field.number({ label: "Running time in minutes", min: 1 }),
        synopsis: field.text({ multiline: true }),
      },
    }),
    screenings: content({
      label: "Screenings",
      path: "/screenings/$slug",
      fields: {
        title: field.text({
          label: "Screening title",
          help: "Use the film title and add the day or hall for a repeat. This also sets the initial URL.",
        }),
        slug: field.slug({ from: "title" }),
        filmId: field.reference({ to: "films", label: "Film" }),
        day: field.select({ options: days.map((day) => day.label) }),
        starts: field.time({ label: "Start time", help: "UK local time." }),
        hall: field.select({ options: halls.map((hall) => hall.label) }),
        captioned: field.boolean({ label: "Open captions", default: false }),
        status: field.select({ options: ["Scheduled", "Cancelled"], default: "Scheduled" }),
        cancellationNote: field.text({
          label: "Public cancellation note",
          optional: true,
          multiline: true,
        }),
      },
      showIf: { cancellationNote: { status: "Cancelled" } },
    }),
  },
  roles: {
    programmeVolunteer: {
      label: "Programme volunteer",
      can: ["films.read", "screenings.read", "screenings.edit", "screenings.publish"],
    },
  },
});
