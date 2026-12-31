import { content, defineSite, field, form, records, single } from "pakshi";
import { shippo } from "pakshi/couriers";

/** A school, with everything that its staff do in Studio. */
export const site = defineSite({
  name: "Mill Street School",
  timeZone: "Europe/London",
  languages: ["en-GB", "fr"],
  email: {
    from: "office@millstreet.example",
    messages: {
      "enquiry.received": {
        title: "Enquiry received",
        when: "Somebody sends the enquiry form.",
        revision: 1,
        editable: ["subject", "opening", "note"],
        example: { name: "Jo" },
        // Only in one language, so that the others fall back to it.
        defaults: {
          "en-GB": {
            subject: "We have your message",
            heading: "Thank you",
            opening: "Hello {name}, the office answers within two days.",
            facts: { name: "Your name" },
          },
        },
      },
      "visit.confirmed": {
        title: "Visit confirmation",
        when: "A family books a visit.",
        revision: 3,
        editable: ["opening"],
        example: { parent: "Jo", child: "Lou", seats: 2, room: "Oak", amount: "20 GBP" },
        optional: ["room"],
        action: {
          labels: { "en-GB": "View visit", fr: "Voir la visite" },
          exampleUrl: "https://millstreet.example/visits/sample",
        },
        layout: [
          "heading",
          { table: ["room"], total: "amount" },
          "opening",
          "button",
          { facts: ["parent", "child", "seats"] },
        ],
        defaults: {
          "en-GB": {
            subject: "Your visit",
            heading: "Confirmed",
            opening: "Hello {parent} and {child}",
            facts: {
              parent: "Name",
              child: "Name",
              seats: "Seats",
              room: "Room",
              amount: "Total paid",
            },
          },
          fr: {
            subject: "Votre visite",
            heading: "Visite confirmée",
            opening: "Bonjour {parent} et {child}",
            facts: {
              parent: "Parent",
              child: "Enfant",
              seats: "Places",
              room: "Salle",
              amount: "Montant payé",
            },
          },
        },
      },
    },
  },
  accounts: {
    join: "anyone",
    signInWith: ["email"],
    fields: {
      clubId: field.reference({
        to: "clubs",
        label: "Runs the club",
        optional: true,
        visitor: "hidden",
      }),
    },
  },
  payments: { currencies: { GBP: "stripe", MUR: "mips" } },
  roles: { helper: { label: "Helper", can: ["visits.edit"] } },
  shop: { couriers: [shippo()], deliverTo: ["GB", "US", "IN", "AE"] },
  menus: {
    main: {
      label: "Main menu",
      default: [
        { path: "/", label: { "en-GB": "Home", fr: "Accueil" } },
        { path: "/visit", label: { "en-GB": "Visit us", fr: "Nous rendre visite" } },
      ],
    },
    footer: { label: "Footer" },
  },
  data: {
    homepage: single({
      path: "/",
      fields: {
        headline: field.text({ default: "Welcome to Mill Street School", translated: true }),
        welcome: field.text({ multiline: true, translated: true, optional: true }),
        photo: field.image({ optional: true }),
        banners: field.blocks({
          optional: true,
          types: {
            booking: { caption: field.text({ translated: true }) },
            visit: {
              label: "Booking",
              version: { of: "booking", number: 2 },
              fields: {
                caption: field.text({ translated: true }),
                note: field.text({ optional: true }),
              },
            },
          },
        }),
        noticeId: field.reference({ to: "articles", optional: true, label: "Shared notice" }),
        openingHours: field.list({
          optional: true,
          fields: {
            day: field.select({ options: ["Weekdays", "Saturday", "Holidays"] }),
            hours: field.text({ help: "Such as 8:30 to 15:30" }),
          },
        }),
      },
    }),
    about: single({
      label: "About us",
      fields: {
        motto: field.text({ optional: true }),
        welcome: field.file({ types: ["video/mp4"], optional: true, label: "Welcome film" }),
        subtitles: field.transcript({ from: "welcome", optional: true }),
        sections: field.blocks({
          optional: true,
          types: {
            words: { text: field.text({ multiline: true }) },
            film: { video: field.file({ types: ["video/mp4"] }), caption: field.text() },
          },
        }),
      },
    }),
    articles: content({
      label: "News",
      path: "/news/$slug",
      fields: {
        title: field.text({ translated: true, maxLength: 80 }),
        slug: field.slug({ from: "title" }),
        photo: field.image(),
        kind: field.select({ options: ["News", "Event"], default: "News" }),
        eventDate: field.date({ optional: true, label: "Day of the event" }),
        body: field.richText({
          translated: true,
          blocks: {
            quote: { words: field.text({ multiline: true }), who: field.text() },
          },
        }),
        next: field.link({ optional: true, label: "Read next" }),
      },
      showIf: { eventDate: { kind: "Event" } },
      indexes: ["kind"],
    }),
    guides: content({
      label: "Guides for families",
      path: "/guides/$slug",
      fields: {
        title: field.text(),
        parentId: field.reference({ to: "guides", optional: true, label: "Page above" }),
        slug: field.slug({ from: "title", under: "parentId" }),
        days: field.select({ many: true, optional: true, options: ["Saturday", "Sunday"] }),
        clubIds: field.reference({ to: "clubs", many: true, optional: true, label: "Clubs" }),
        booking: field.text({ optional: true }),
        waitlist: field.text({ optional: true }),
      },
      showIf: {
        clubIds: { days: { not: null } },
        booking: { clubIds: { not: null } },
        waitlist: { days: null },
      },
    }),
    clubs: content({
      label: "After-school clubs",
      fields: {
        name: field.text(),
        day: field.select({ options: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"] }),
        teacher: field.text(),
        places: field.number({ min: 1 }),
        price: field.money({ currency: "GBP", optional: true }),
      },
    }),
    visits: records({
      label: "School visits",
      fields: {
        family: field.text(),
        email: field.text({ format: "email" }),
        phone: field.text({ format: "phone", optional: true }),
        children: field.number({ min: 1, max: 6 }),
        days: field.list({ label: "Days that suit them", fields: { day: field.date() } }),
        status: field.select({ options: ["Waiting", "Confirmed", "Declined"], default: "Waiting" }),
        visitOn: field.date({ optional: true, label: "Visit on" }),
        note: field.text({ multiline: true, optional: true }),
      },
      indexes: ["status", "visitOn"],
      todo: { status: "Waiting" },
      views: ["table", { board: "status" }, { calendar: "visitOn" }],
    }),
    lessons: records({
      label: "Music lessons",
      fields: {
        child: field.text(),
        teacher: field.text(),
        startsAt: field.datetime({ label: "Begins" }),
        endsAt: field.datetime({ label: "Ends" }),
      },
      capacity: { max: 1, per: ["teacher"], during: ["startsAt", "endsAt"] },
      indexes: ["startsAt"],
      views: [{ calendar: ["startsAt", "endsAt"] }],
    }),
    clubPlaces: records({
      label: "Club places",
      fields: {
        child: field.text(),
        clubId: field.reference({ to: "clubs", label: "Club" }),
        visitId: field.reference({ to: "visits", label: "Family", optional: true }),
      },
      indexes: ["clubId", "visitId"],
    }),
    absences: records({
      owned: true,
      whenAccountDeleted: "delete",
      fields: {
        child: field.text(),
        born: field.date({ optional: true, label: "Date of birth" }),
        day: field.date(),
        reason: field.text({ multiline: true, optional: true }),
        note: field.text({ optional: true, label: "Number of the doctor's note" }),
      },
      unique: ["note"],
      indexes: ["day"],
    }),
    enquiries: form({
      label: "Enquiries",
      reply: "enquiry.received",
      staffQuestions: true,
      fields: {
        name: field.text({ label: "Your name" }),
        email: field.text({ format: "email", label: "Your email" }),
        message: field.text({ multiline: true, label: "Your message" }),
      },
    }),
  },
});
