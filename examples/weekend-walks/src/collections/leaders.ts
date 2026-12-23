import { collection, text } from "@pakshi/content";

export const leaders = collection({
  publishing: true,
  label: "Walk leaders",
  fields: {
    name: text({ label: "Name", required: true }),
    bio: text({ label: "About", localized: true, multiline: true }),
  },
});
