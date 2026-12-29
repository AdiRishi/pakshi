import { defineExtension } from "@pakshi/module";
import { defineSite, field } from "pakshi";
import { startTestSite } from "pakshi/testing";
import { afterAll, expect, it } from "vitest";

const seats = defineExtension({
  id: "pakshi-seats",
  data: {},
  events: { sold: { row: field.number({ min: 1 }), vip: field.boolean({ default: false }) } },
  setup(own) {
    let firstAttempt = true;
    own.job("sell", {
      cron: "0 9 * * *",
      async run() {
        await own.system.batch((_, { emit }) => emit("sold", { row: 3 }));
        if (firstAttempt) {
          firstAttempt = false;
          throw new Error("The printer has no paper.");
        }
      },
    });
    return {};
  },
});

const site = defineSite({
  name: "A theatre",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  email: { from: "tickets@theatre.example" },
  data: {},
  extensions: { seats: seats({}) },
});
const sold: { row: number; vip: boolean; eventId: string }[] = [];
site.on("seats.sold", { name: "Note the seat", run: (event) => void sold.push(event) });
for (const subject of ["Your ticket", "Your receipt"])
  site.on("seats.sold", {
    name: subject,
    run: ({ eventId }) =>
      site.system.email.send({ to: "asha@home.example", subject, text: "Hello", once: eventId }),
  });

const local = await startTestSite(site, { now: "2027-02-01" });
afterAll(() => local.stop());

it("keeps the sale ID on retry so each handler sends its email exactly once", async () => {
  await local.advance("1 day");
  expect(sold).toMatchObject([
    { row: 3, vip: false, eventId: expect.any(String) },
    { row: 3, vip: false, eventId: sold[0]?.eventId },
  ]);
  const subjects = (await local.emails()).map(({ subject }) => subject);
  expect(subjects.toSorted()).toEqual(["Your receipt", "Your ticket"]);
});
