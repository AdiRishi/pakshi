import { defineSite, field, records } from "pakshi";
import { startTestSite } from "pakshi/testing";
import { afterAll, expect, it } from "vitest";

const site = defineSite({
  name: "A school",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  data: { workshops: records({ fields: { title: field.text() }, unique: ["title"] }) },
  events: {
    "workshop.confirmed": { title: field.text(), on: field.date() },
    "workshop.moved": {},
    "workshop.copied": {
      created: field.datetime(),
      removed: field.text(),
      payment: field.text(),
      subscription: field.text(),
      collection: field.text(),
    },
  },
});
const heard = new Map<string, string[]>();
site.on("workshop.confirmed", {
  name: "Note it",
  run: ({ title, on }) => {
    heard.set(title, [...(heard.get(title) ?? []), on]);
  },
});
let moves = 0;
site.on("workshop.moved", {
  name: "Move it again",
  async run() {
    moves += 1;
    await site.emit("workshop.moved", {});
  },
});
const copied: unknown[] = [];
site.on("workshop.copied", {
  name: "Note the copy",
  run: ({ eventId, ...values }) => void copied.push([typeof eventId, values]),
});
const local = await startTestSite(site);
afterAll(() => local.stop());

it("does what a page leaves for later, and an event with the same `once` a single time", async () => {
  const visitor = await local.visitor();
  await visitor.run(async () => {
    for (const title of ["Clay", "Glaze"])
      await site.emit("workshop.confirmed", { title, on: "2027-03-04" }, { once: "request 1" });
    await site.emit("workshop.confirmed", { title: "Kiln", on: "2027-03-05" });
  });
  expect(heard.get("Clay")).toEqual(["2027-03-04"]);
  expect(heard.has("Glaze")).toBe(false);
  expect(heard.get("Kiln")).toEqual(["2027-03-05"]);
});

it("confirms only the workshop date whose batch succeeded", async () => {
  const visitor = await local.visitor();
  await visitor.run(async () => {
    const add = (on: string) =>
      site.system.batch((data, { emit }) => {
        emit("workshop.confirmed", { title: "Raku", on });
        data.workshops.create({ title: "Raku" });
      });
    await add("2027-03-06");
    await expect(add("2027-03-07")).rejects.toMatchObject({ code: "duplicate" });
  });
  expect(heard.get("Raku")).toEqual(["2027-03-06"]);
});

it("stops a handler that sets itself off again", async () => {
  const visitor = await local.visitor();
  await visitor.run(() => site.emit("workshop.moved", {}));
  const delivered = moves;
  expect(delivered).toBeGreaterThan(1);
  await local.advance("1 hour");
  expect(moves).toBe(delivered);
  await visitor.run(() => site.emit("workshop.confirmed", { title: "Firing", on: "2027-03-08" }));
  expect(heard.get("Firing")).toEqual(["2027-03-08"]);
});

it("gives a handler exactly what was sent, also under names that Pakshi's own events use", async () => {
  const visitor = await local.visitor();
  const values = {
    created: new Date("2027-03-04T09:00:00Z"),
    removed: "Clay",
    payment: "p1",
    subscription: "s1",
    collection: "workshops",
  };
  await visitor.run(() => site.emit("workshop.copied", values));
  expect(copied).toEqual([["string", values]]);
});
