import { content, defineSite, field, records, single } from "pakshi";

import {
  ages,
  barnHolds,
  languages,
  mains,
  parts,
  seatsAtTable,
  seatsOnBus,
  timeZone,
} from "./wedding";

const answer = (label: string) => field.select({ label, options: ["Yes", "No"], optional: true });

export const site = defineSite({
  name: "Leela and Tomasz",
  timeZone,
  languages,
  email: { from: "Leela and Tomasz <hello@leela-and-tomasz.example>" },
  data: {
    home: single({
      label: "Front page and invitation",
      path: "/$language",
      fields: {
        headline: field.text({
          label: "Headline",
          translated: true,
          default: {
            en: "Leela and Tomasz are getting married",
            pl: "Leela i Tomasz biorą ślub",
          },
        }),
        welcome: field.text({
          label: "Welcome",
          help: "The words under the headline.",
          multiline: true,
          translated: true,
          default: {
            en: "Saturday 19 June 2027, in a barn near Fort William. Three days, three families, one mountain that will be hidden in cloud. Bring a raincoat and shoes that can dance.",
            pl: "Sobota, 19 czerwca 2027, stodoła niedaleko Fort William w Szkocji. Trzy dni, trzy rodziny i jedna góra, która schowa się w chmurach. Weźcie kurtki przeciwdeszczowe i buty do tańca.",
          },
        }),
        invitation: field.text({
          label: "Words of the invitation email",
          help: "They come after “Dear …”, and before the household's link.",
          multiline: true,
          translated: true,
          default: {
            en: "We are getting married in a barn near Fort William, and we want you there.\n\nBehind the link below is the plan, and a few questions: who comes, what they eat, and which song gets them onto the dance floor. You need no password.",
            pl: "Bierzemy ślub w stodole niedaleko Fort William w Szkocji i chcemy, żebyście z nami byli.\n\nPod linkiem poniżej jest plan i kilka pytań: kto przyjedzie, co będzie jeść i przy jakiej piosence nie usiedzi. Nie potrzebujecie hasła.",
          },
        }),
      },
    }),
    details: single({
      label: "Dates and Meera's number",
      fields: {
        meeraPhone: field.text({
          label: "Meera's phone number",
          format: "phone",
          default: "+44 7700 900619",
        }),
        replyUntil: field.date({
          label: "Last day to answer",
          help: "Guests can change their answers until the end of this day. The reminder goes out a week before.",
          default: "2027-05-01",
        }),
        photosFrom: field.date({ label: "Guests can add photos from", default: "2027-06-20" }),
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
        { name: "barn", max: barnHolds, where: { wedding: "Yes" } },
        { name: "bus", max: seatsOnBus, where: { bus: true } },
        { name: "table", max: seatsAtTable, per: ["tableId"], where: "all" },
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
