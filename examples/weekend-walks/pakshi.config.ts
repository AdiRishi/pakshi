import { access } from "@pakshi/access";
import { auth } from "@pakshi/auth";
import { commerce } from "@pakshi/commerce";
import { content } from "@pakshi/content";
import { forms } from "@pakshi/forms";
import { media } from "@pakshi/media";
import { orders } from "@pakshi/orders";
import { checkout } from "@pakshi/payments";
import { subscriptions } from "@pakshi/subscriptions";
import { data, defineDiscount, defineSite, on, schedule } from "pakshi";

import { walkIds } from "./src/audio-walks.ts";
import { leaders } from "./src/collections/leaders.ts";
import { walks } from "./src/collections/walks.ts";
import { groupEnquiry } from "./src/forms/group-enquiry.ts";
import { defaultLocale, locales } from "./src/locale.ts";
import { offers } from "./src/offers.ts";

export default defineSite(
  {
    modules: {
      auth: auth({
        codeEmails: {
          fr: {
            subject: "Votre code de vérification",
            text: "Votre code de vérification est {code}. Il expire dans {minutes} minutes. Ne communiquez jamais ce code. Si vous ne l'avez pas demandé, ignorez cet e-mail.",
          },
        },
      }),
      data: data({
        collections: {
          bookings: {
            label: "Bookings",
            fields: { contact: "text", places: "integer", requestedDates: "dates" },
            managed: { confirmedDate: "date" },
          },
          journals: {
            label: "Walk journals",
            fields: { walk: "text", visitedStops: { type: "text", editable: true } },
          },
        },
      }),
      content: content({ locales, defaultLocale, collections: { walks, leaders } }),
      forms: forms({
        definitions: { "group-enquiry": groupEnquiry },
        notify: "duty",
      }),
      media: media(),
      access: access(),
      checkout: checkout({ offers, returnPath: "/checkout" }),
      subscriptions: subscriptions(),
      orders: orders({ path: "/order" }),
      commerce: commerce(),
    },
  },
  [
    on("checkout.paid", async ({ checkout, site }) => {
      if (!checkout.recipientId) return;
      for (const walk of walkIds) {
        if (!checkout.resources.includes(walk)) continue;
        const key = checkout.resources.length === 1 ? checkout.id : checkout.id + ":" + walk;
        const journal = await site.data.journals.createIfAbsent(key, { walk, visitedStops: "[]" });
        if (journal.status !== "saved") throw new Error("Could not start the listening journal.");
      }
    }),
    schedule({
      name: "check-calendar",
      cron: "0 9 * * MON",
      timezone: "Europe/London",
      async run({ site, scheduledAt }) {
        for (const locale of locales) {
          const { items } = await site.content.walks.list({
            locale,
            where: { startsAt: { gte: new Date(scheduledAt) } },
            limit: 1,
          });
          if (!items.length) throw new Error("No upcoming walk in " + locale);
        }
      },
    }),
    defineDiscount("cards", ({ quantity }) =>
      quantity >= 3 ? { label: "Three or more packs", percentOff: 15 } : null,
    ),
  ],
);
