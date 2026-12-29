import { defineSite, field, single } from "pakshi";

export const site = defineSite({
  name: "Slake",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  email: { from: "orders@slake.example" },
  payments: { currencies: { GBP: "stripe" } },
  shop: {
    path: "/pieces/$slug",
    deliverTo: ["GB"],
    fields: {
      flaw: field.text({
        label: "What is wrong with it",
        help: "Say what the flaw is, where it is, and what the piece can't be used for.",
        multiline: true,
      }),
      flawPicture: field.image({
        label: "Close-up of the flaw",
        help: "Buyers see this above the button that adds the piece to their basket.",
      }),
      size: field.text({
        label: "Size",
        help: "Height, width and how much it holds.",
        optional: true,
      }),
    },
  },
  pages: {
    look: {
      accent: "#2b3a78",
      background: "#e4e7e1",
      text: "#22312f",
      font: "/fonts/cabin.woff2",
    },
  },
  data: {
    home: single({
      label: "The shelf",
      path: "/",
      fields: {
        headline: field.text({ default: "Weekend seconds" }),
        intro: field.text({
          multiline: true,
          default:
            "One of each, made by the two of us in Whitby. Every piece here came out of the kiln with a flaw, and we show you what it is.",
        }),
        delivery: field.text({
          label: "Post and pickup",
          help: "This is only the wording. Change the charges under Settings, Delivery.",
          default:
            "We post within Britain for £5. Pickup from our workshop in Whitby is free, on Saturday and Sunday from 10 to 4.",
        }),
      },
    }),
  },
});
