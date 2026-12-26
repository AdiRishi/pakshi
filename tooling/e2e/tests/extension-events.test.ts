import { defineExtension } from "@pakshi/module";
import { defineSite, field } from "pakshi";
import { startTestSite } from "pakshi/testing";
import { afterAll, expect, it } from "vitest";

let failures = 1;
const seats = defineExtension({
  id: "pakshi-seats",
  data: {},
  events: { sold: { row: field.number({ min: 1 }), vip: field.boolean({ default: false }) } },
  setup(own) {
    own.job("sell", {
      cron: "0 9 * * *",
      run: async () => {
        await own.emit("sold", { row: 3 });
        if ((failures -= 1) >= 0) throw new Error("The printer has no paper.");
      },
    });
    return {
      sell: (row: number) => own.emit("sold", { row }),
      sellBoth: (rows: readonly number[]) =>
        own.system.batch((_, { emit }) => {
          for (const row of rows) emit("sold", { row });
        }),
    };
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
const local = await startTestSite(site);
afterAll(() => local.stop());

it("tells the site what an extension did, and the same event again when its handler is repeated", async () => {
  await local.advance("1 day");
  expect(sold).toMatchObject([
    { row: 3, vip: false },
    { row: 3, vip: false },
  ]);
  expect(sold[0]?.eventId).toBe(sold[1]?.eventId);

  const visitor = await local.visitor();
  await expect(visitor.run(() => site.extensions.seats.sell(0))).rejects.toThrow("sold.row");
  expect(sold).toHaveLength(2);
  // Both or neither.
  await expect(visitor.run(() => site.extensions.seats.sellBoth([5, 0]))).rejects.toThrow(
    "sold.row",
  );
  expect(sold).toHaveLength(2);
  await visitor.run(() => site.extensions.seats.sellBoth([5, 6]));
  expect(sold.slice(2).map(({ row }) => row)).toEqual([5, 6]);
});

it("sends the email of each handler, although both name it after the event", async () => {
  const visitor = await local.visitor();
  await visitor.run(() => site.extensions.seats.sell(7));
  const subjects = (await local.emails()).map(({ subject }) => subject);
  expect(subjects.slice(-2).toSorted()).toEqual(["Your receipt", "Your ticket"]);
});
