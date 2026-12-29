import { defineSite, field, records } from "pakshi";
import { startTestSite } from "pakshi/testing";
import { afterAll, expect, it } from "vitest";

const site = defineSite({
  name: "A school",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  accounts: { join: "anyone" },
  email: { from: "desk@school.example" },
  data: { visits: records({ fields: { person: field.text() }, unique: ["person"] }) },
  events: { "visit.asked": { person: field.text(), at: field.datetime() } },
  secrets: ["CRM_KEY", "PRINTER_KEY"],
  webhooks: {
    printer: { secret: "PRINTER_KEY", events: [] },
    crm: { secret: "CRM_KEY", events: ["visit.asked", "account.created"] },
  },
});
const local = await startTestSite(site, { now: "2027-03-04" });
afterAll(() => local.stop());

it("tells a service about an event as a handler hears it, and only if it happened", async () => {
  const visitor = await local.visitor();
  const ask = (person: string) =>
    visitor.run(() =>
      site.system.batch((data, { emit }) => {
        data.visits.create({ person });
        emit("visit.asked", { person, at: new Date("2027-03-05T09:00:00Z") });
      }),
    );
  await ask("Asha");
  await expect(ask("Asha")).rejects.toMatchObject({ code: "duplicate" });
  expect(local.sentTo("crm")).toEqual([
    {
      type: "visit.asked",
      timestamp: expect.stringMatching(/^2027-03-04T00:00:0/u),
      data: expect.objectContaining({ person: "Asha", at: "2027-03-05T09:00:00.000Z" }),
    },
  ]);
  await local.visitor({ email: "ravi@home.example", name: "Ravi" });
  expect(local.sentTo("crm").at(-1)).toMatchObject({
    type: "account.created",
    data: { account: { email: "ravi@home.example" } },
  });
});

it("sends what the site's code wrote, exactly and a single time", async () => {
  const visitor = await local.visitor();
  const body = { hello: { $date: "never" }, count: 2 };
  await visitor.run(async () => {
    for (let time = 0; time < 2; time += 1)
      await site.system.webhooks.printer.send(body, { once: "greeting" });
  });
  expect(local.sentTo("printer")).toEqual([body]);
});
