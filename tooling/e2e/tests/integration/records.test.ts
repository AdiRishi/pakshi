import { defineSite, field, records, refused, single } from "pakshi";
import { startTestSite } from "pakshi/testing";
import { afterAll, expect, it } from "vitest";

const site = defineSite({
  name: "A film club",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  data: {
    home: single({ path: "/", fields: { headline: field.text({ default: "Welcome" }) } }),
    seats: records({
      fields: {
        evening: field.date(),
        people: field.number({ min: 1 }),
        link: field.privateLink({ path: "/seats/$token" }),
      },
      capacity: { max: 10, per: ["evening"], counts: "people" },
    }),
  },
});
const local = await startTestSite(site);
afterAll(() => local.stop());

const evening = "2027-03-01";
async function book(people: number) {
  try {
    return (await site.system.data.seats.create({ evening, people })).id;
  } catch (error) {
    if (refused(error, "full")) return "full";
    throw error;
  }
}

it("sells the last seats once, and finds a booking by its link", async () => {
  const visitor = await local.visitor();
  await visitor.run(async () => {
    const tries = await Promise.all(Array.from({ length: 12 }, () => book(2)));
    expect(tries.filter((one) => one === "full")).toHaveLength(7);
    expect(await site.data.seats.left({ evening })).toBe(0);

    const { items } = await site.system.data.seats.list({
      where: { evening },
      withPrivate: true,
      limit: 10,
    });
    const [first, second] = items;
    if (!first || !second) throw new Error("Five bookings were saved.");
    expect(first.link.url).toBe(`https://site.test/seats/${first.link.token}`);
    expect(await site.system.data.seats.get({ link: first.link.token })).toMatchObject({
      id: first.id,
    });

    await site.system.batch((data) => {
      data.seats.delete(first.id);
      data.seats.update(second.id, { people: 4 });
    });
    expect(await site.data.seats.left({ evening })).toBe(0);
  });
});

it("shows visitors the default homepage before staff first publish it", async () => {
  const visitor = await local.visitor();
  const home = await visitor.run(() => site.data.home.get());
  expect(home).toMatchObject({ headline: "Welcome", url: "https://site.test/" });
});
