import { boolean, collection, datetime, text } from "../../sdk.ts"

export const courses = collection({
  fields: {
    title: text({
      key: "course_title",
      description: "Name shown in the course catalogue.",
    }),
    startsAt: datetime({
      key: "course_start",
      description: "When the class begins.",
    }),
    published: boolean({
      key: "course_public",
      description: "Visible to visitors.",
    }),
  },
})
