import { access } from "@pakshi/access";
import { auth } from "@pakshi/auth";
import { commerce } from "@pakshi/commerce";
import { content } from "@pakshi/content";
import { customers } from "@pakshi/customers";
import { email } from "@pakshi/email";
import { forms } from "@pakshi/forms";
import { media } from "@pakshi/media";
import { orders } from "@pakshi/orders";
import { checkout } from "@pakshi/payments";
import { subscriptions } from "@pakshi/subscriptions";
import { action, date, defineDiscount, defineSite, on, schedule } from "pakshi";

import { walkIds } from "./src/audio-walks.ts";
import { bookings } from "./src/collections/bookings.ts";
import { journals } from "./src/collections/journals.ts";
import { leaders } from "./src/collections/leaders.ts";
import { recordings } from "./src/collections/recordings.ts";
import { walks } from "./src/collections/walks.ts";
import { confirmBooking } from "./src/confirm-booking.ts";
import { timeZone } from "./src/dates.ts";
import { forgetVisitor } from "./src/forget-visitor.server.ts";
import { groupEnquiry } from "./src/forms/group-enquiry.ts";
import { startJournal } from "./src/journals.server.ts";
import { defaultLocale, locales } from "./src/locale.ts";
import { offers, tax } from "./src/offers.ts";

export default defineSite(
  {
    timeZone,
    collections: { walks, leaders, bookings, journals, recordings },
    modules: {
      auth: auth({
        codeEmails: {
          fr: {
            subject: "Votre code de vérification",
            text: "Votre code de vérification est {code}. Il expire dans {minutes} minutes. Ne communiquez jamais ce code. Si vous ne l'avez pas demandé, ignorez cet e-mail.",
          },
        },
      }),
      content: content({ locales, defaultLocale }),
      email: email(),
      forms: forms({
        definitions: { "group-enquiry": groupEnquiry },
        notify: "duty",
      }),
      media: media(),
      customers: customers(),
      access: access(),
      checkout: checkout({ offers, tax, returnPath: "/checkout" }),
      subscriptions: subscriptions(),
      orders: orders({ path: "/order" }),
      commerce: commerce(),
    },
  },
  [
    on("checkout.paid", async ({ checkout, site }) => {
      if (!checkout.recipientId) return;
      for (const walk of walkIds)
        if (checkout.resources.includes(walk))
          await startJournal(site.data.journals, checkout.recipientId, walk);
    }),
    on("visitor.deleted", ({ visitor, site }) => forgetVisitor(site.data, visitor.id)),
    action("bookings", "confirm", {
      label: "Confirm a date",
      input: { date: date({ label: "Date", required: true }) },
      run: ({ site, record, input }) => confirmBooking(site.data.bookings, record, input.date),
    }),
    schedule({
      name: "check-calendar",
      cron: "0 9 * * MON",
      async run({ site, scheduledAt }) {
        for (const locale of locales) {
          const { items } = await site.content.walks.list({
            locale,
            where: { startsAt: { gte: scheduledAt } },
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
