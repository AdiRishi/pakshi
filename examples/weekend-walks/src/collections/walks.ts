import { blocks, collection, datetime, media, number, reference, text } from "@pakshi/content";

export const walks = collection({
  publishing: true,
  label: "Walks",
  fields: {
    title: text({ label: "Title", required: true, localized: true }),
    startsAt: datetime({ label: "Start", required: true }),
    meetingPoint: text({ label: "Meeting point", required: true, localized: true }),
    slug: text({ label: "Web address", unique: true }),
    summary: text({ label: "Summary", localized: true, multiline: true }),
    photo: media({ label: "Photo" }),
    photoAlt: text({ label: "Photo description", localized: true }),
    distanceKm: number({ label: "Distance in kilometres" }),
    leader: reference("leaders", { label: "Walk leader" }),
    body: blocks(
      {
        directions: { text: text({ label: "Directions", required: true, multiline: true }) },
        stop: {
          title: text({ label: "Stop", required: true }),
          note: text({ label: "What to look for", multiline: true }),
        },
      },
      { label: "Route", localized: true },
    ),
  },
  indexes: [["startsAt"]],
});
