import { content, defineSite, field, records, single } from "pakshi";

import { ages, barnHolds, languages, mains, parts, seatsAtTable, seatsOnBus } from "./wedding";

const answer = (label: string) => field.select({ label, options: ["Yes", "No"], optional: true });

export const site = defineSite({
  name: "Leela and Tomasz",
  timeZone: "Europe/London",
  languages,
  email: { from: "Leela and Tomasz <hello@leela-and-tomasz.example>" },
  data: {
    home: single({
      label: "Front page and invitation",
      path: "/$language",
      fields: {
        welcome: field.text({
          label: "Welcome",
          help: "The words under your names. Empty means the words that are there now.",
          optional: true,
          multiline: true,
          translated: true,
        }),
        invitation: field.text({
          label: "Words of the invitation email",
          help: "They come after “Dear …”, and before the household's link. Empty means our words.",
          optional: true,
          multiline: true,
          translated: true,
        }),
      },
    }),
    settings: single({
      label: "Dates and Meera's number",
      fields: {
        meeraPhone: field.text({
          label: "Meera's phone number",
          format: "phone",
          default: "+44 7700 900619",
        }),
        replyUntil: field.date({
          label: "Last day to answer",
          help: "Guests can change their answers until the end of this day. The reminder goes out a week before. Empty means 1 May 2027.",
          optional: true,
        }),
        photosFrom: field.date({
          label: "Guests can add photos from",
          help: "Empty means 20 June 2027, the day after the wedding.",
          optional: true,
        }),
      },
    }),
    days: content({
      label: "The three days",
      fields: {
        title: field.text({ label: "Title", translated: true }),
        part: field.select({
          label: "Which part",
          help: "Households who are invited to this part see this text with their link.",
          options: parts,
        }),
        onFrontPage: field.boolean({
          label: "Show it on the front page",
          help: "The front page is for everybody. Leave this off for something that not everybody is invited to.",
          default: false,
        }),
        starts: field.datetime({ label: "Starts" }),
        ends: field.datetime({ label: "Ends", optional: true }),
        place: field.text({ label: "Place", multiline: true, translated: true }),
        map: field.text({ label: "Link to a map", format: "url", optional: true }),
        wear: field.text({ label: "What to wear", multiline: true, translated: true }),
        words: field.richText({ label: "What happens", translated: true }),
      },
      indexes: ["starts"],
    }),
    notes: content({
      label: "Good to know",
      fields: {
        title: field.text({ label: "Title", translated: true }),
        words: field.richText({ label: "Text", translated: true }),
        position: field.number({
          label: "Position",
          help: "The lowest number comes first.",
          default: 10,
        }),
      },
      indexes: ["position"],
    }),
    households: records({
      label: "Households",
      fields: {
        name: field.text({
          label: "Name",
          help: "It comes after “Dear”, as in “Nowaks” or “Auntie Priya”.",
          maxLength: 80,
        }),
        email: field.text({
          label: "Email",
          help: "Leave it empty for people whom you phone.",
          format: "email",
          optional: true,
        }),
        language: field.select({
          label: "Language",
          options: ["English", "Polish"],
          default: "English",
        }),
        invitedTo: field.select({
          label: "Invited to",
          options: parts,
          many: true,
          default: ["wedding", "walk"],
        }),
        song: field.text({ label: "Song for the party", maxLength: 200, optional: true }),
        invitedAt: field.datetime({ label: "Invitation sent", optional: true, readOnly: true }),
        link: field.privateLink({ label: "Their link", path: "/invitation/$token" }),
      },
      indexes: ["name"],
    }),
    guests: records({
      label: "Guests",
      fields: {
        name: field.text({ label: "Name", maxLength: 80 }),
        householdId: field.reference({
          to: "households",
          label: "Household",
          whenDeleted: "delete",
        }),
        wedding: answer("Ceremony and dinner"),
        dinner: field.select({
          label: "Dinner",
          options: [...mains, "Children's dinner", "No dinner (baby)"],
          optional: true,
        }),
        bus: field.boolean({ label: "On the bus", help: "From Fort William station on Saturday." }),
        tableId: field.reference({
          to: "tables",
          label: "Table",
          optional: true,
          whenDeleted: "clear",
        }),
        mehndi: answer("Mehndi"),
        walk: answer("Walk"),
        age: field.select({
          label: "Age",
          help: "Children get the children's dinner. Babies get a place and no dinner.",
          options: ages,
          default: "Adult",
        }),
        allergies: field.text({
          label: "Allergies",
          multiline: true,
          maxLength: 500,
          optional: true,
        }),
      },
      capacity: [
        { max: barnHolds, when: { wedding: "Yes" } },
        { max: seatsOnBus, when: { bus: true } },
        { max: seatsAtTable, per: ["tableId"] },
      ],
      indexes: ["householdId", "wedding", "bus", "tableId"],
    }),
    tables: records({
      label: "Tables",
      fields: { name: field.text({ label: "Name", maxLength: 40 }) },
      unique: ["name"],
    }),
    photos: records({
      label: "Photos from guests",
      fields: {
        photo: field.image({ label: "Photo" }),
        householdId: field.reference({ to: "households", label: "From" }),
      },
      indexes: ["createdAt"],
    }),
  },
});
