import { startTestSite } from "pakshi/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Answers } from "../src/answers";
import { readInvitation, saveAnswers } from "../src/invitation";
import { site } from "../src/site";
import type { Part } from "../src/wedding";

const local = await startTestSite(site, { now: "2027-03-01" });
afterAll(() => local.stop());
await local.publish("settings", {
  meeraPhone: "+44 7700 900619",
  replyUntil: "2027-05-01",
  photosFrom: "2027-06-20",
});
const guest = await local.visitor();

const yes = { wedding: "Yes", walk: "No", main: "Vegan", allergies: "", bus: false } as const;

/** Makes a household, and answers for all of it with its own link. */
function invite(name: string, people: number, invitedTo: readonly Part[] = ["wedding", "walk"]) {
  return guest.run(async () => {
    const { id } = await site.data.households.create({ name, invitedTo });
    const ids = await site.batch((data) =>
      Array.from({ length: people }, (_, place) =>
        data.guests.create({ householdId: id, name: `${name} ${place + 1}` }),
      ),
    );
    const household = await site.data.households.get(id, { withPrivate: true });
    if (!household) throw new Error("The household is gone.");
    const { token } = household.link;
    return {
      ids,
      token,
      answer: (reply: (place: number) => Omit<Answers["guests"][number], "id"> = () => yes) =>
        guest.run(() =>
          saveAnswers(token, {
            song: "",
            guests: ids.map((guestId, place) => ({ id: guestId, ...reply(place) })),
          }),
        ),
      read: () => guest.run(() => readInvitation(token)),
    };
  });
}

describe("one household", () => {
  it("keeps what each person said, and nothing about a part they aren't invited to", async () => {
    const nowaks = await invite("Nowaks", 2);
    await nowaks.answer((place) => ({
      ...yes,
      mehndi: "Yes",
      allergies: place === 0 ? "Walnuts" : "",
    }));
    const { guests } = await nowaks.read();
    expect(guests).toMatchObject([
      { name: "Nowaks 1", mehndi: null, wedding: "Yes", dinner: "Vegan", allergies: "Walnuts" },
      { name: "Nowaks 2", mehndi: null, wedding: "Yes", dinner: "Vegan", allergies: null },
    ]);
    await nowaks.answer(() => ({ ...yes, wedding: "No" }));
    expect((await nowaks.read()).guests).toMatchObject([
      { wedding: "No", dinner: null },
      { wedding: "No", dinner: null },
    ]);
  });

  it("saves nothing while somebody has no answer or no dinner", async () => {
    const menons = await invite("Menons", 2);
    expect(await menons.answer((place) => (place ? { ...yes, main: undefined } : yes))).toBe(
      "incomplete",
    );
    expect((await menons.read()).guests).toMatchObject([{ wedding: null }, { wedding: null }]);
  });

  it("can't answer for another household", async () => {
    const mine = await invite("Kowalskis", 1);
    const other = await invite("Frasers", 1);
    const [id = ""] = other.ids;
    const answer = guest.run(() => saveAnswers(mine.token, { song: "", guests: [{ id, ...yes }] }));
    expect(await answer).toBe("incomplete");
    expect((await other.read()).guests).toMatchObject([{ wedding: null }]);
  });
});

describe("the bus", () => {
  it("gives the last seat to one of two who ask at once, and passes one on inside a household", async () => {
    const early = await invite("Early", 47);
    expect(await early.answer(() => ({ ...yes, bus: true }))).toBe("saved");
    const [one, two] = [await invite("One", 2), await invite("Two", 2)];
    const first = (place: number) => ({ ...yes, bus: place === 0 });
    expect((await Promise.all([one.answer(first), two.answer(first)])).toSorted()).toEqual([
      "busFull",
      "saved",
    ]);
    const lucky = (await one.read()).guests.some(({ bus }) => bus) ? one : two;
    expect(await lucky.answer((place) => ({ ...yes, bus: place === 1 }))).toBe("saved");
    expect((await lucky.read()).guests).toMatchObject([{ bus: false }, { bus: true }]);
    await early.answer(() => ({ ...yes, wedding: "No", bus: true }));
    expect((await lucky.read()).busSeatsLeft).toBe(47);
  });
});

describe("the barn", () => {
  beforeAll(async () => {
    const taken = await guest.run(() => site.data.guests.count({ where: { wedding: "Yes" } }));
    const many = await Promise.all([invite("Many", 60), invite("Others", 59 - taken)]);
    for (const household of many) await household.answer();
  });

  it("holds 120, and takes a household as a whole or not at all", async () => {
    const pair = await invite("Pair", 2);
    expect(await pair.answer()).toBe("barnFull");
    expect((await pair.read()).guests).toMatchObject([{ wedding: null }, { wedding: null }]);
    expect(await pair.answer((place) => ({ ...yes, wedding: place ? "Yes" : "No" }))).toBe("saved");
    expect(await pair.answer((place) => ({ ...yes, wedding: place ? "No" : "Yes" }))).toBe("saved");
    expect(await guest.run(() => site.data.guests.count({ where: { wedding: "Yes" } }))).toBe(120);
  });
});
