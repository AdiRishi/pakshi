import { startTestSite } from "pakshi/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Answers } from "../src/answers";
import { sendAnswers } from "../src/calls";
import { readInvitation } from "../src/invitation";
import { site } from "../src/site";
import type { Part } from "../src/wedding";

const local = await startTestSite(site, { now: "2027-03-01" });
afterAll(() => local.stop());
const guest = await local.visitor();

const yes = { wedding: "Yes", walk: "No", main: "Vegan", allergies: "", bus: false } as const;

/** Makes a household, and answers for all of it with its own link. */
function invite(name: string, people: number, invitedTo: readonly Part[] = ["wedding", "walk"]) {
  return guest.run(async () => {
    const { id } = await site.system.data.households.create({ name, invitedTo });
    const ids = await site.system.batch((data) =>
      Array.from({ length: people }, (_, place) =>
        data.guests.create({ householdId: id, name: `${name} ${place + 1}` }),
      ),
    );
    const household = await site.system.data.households.get({ id }, { withPrivate: true });
    if (!household) throw new Error("The household is gone.");
    const { token } = household.link;
    return {
      ids,
      token,
      answer: (reply: (place: number) => Omit<Answers["guests"][number], "guestId"> = () => yes) =>
        guest.run(() =>
          sendAnswers({
            token,
            guests: ids.map((guestId, place) => ({ guestId, ...reply(place) })),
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
    const answer = await menons.answer((place) => (place ? { ...yes, main: null } : yes));
    expect(answer).toMatchObject({ code: "incomplete" });
    expect((await menons.read()).guests).toMatchObject([{ wedding: null }, { wedding: null }]);
  });

  it("can't answer for another household", async () => {
    const mine = await invite("Kowalskis", 1);
    const other = await invite("Frasers", 1);
    const [guestId = ""] = other.ids;
    const guests = [{ guestId, ...yes }];
    const answer = await guest.run(() => sendAnswers({ token: mine.token, guests }));
    expect(answer).toMatchObject({ code: "incomplete" });
    expect((await other.read()).guests).toMatchObject([{ wedding: null }]);
  });
});

describe("the bus", () => {
  it("gives the last seat to one of two who ask at once, and passes one on inside a household", async () => {
    const early = await invite("Early", 47);
    expect(await early.answer(() => ({ ...yes, bus: true }))).toMatchObject({ ok: true });
    const [one, two] = [await invite("One", 2), await invite("Two", 2)];
    const first = (place: number) => ({ ...yes, bus: place === 0 });
    const both = await Promise.all([one.answer(first), two.answer(first)]);
    expect(both.map((answer) => (answer.ok ? "saved" : answer.code)).toSorted()).toEqual([
      "bus_full",
      "saved",
    ]);
    const lucky = (await one.read()).guests.some(({ bus }) => bus) ? one : two;
    expect(await lucky.answer((place) => ({ ...yes, bus: place === 1 }))).toMatchObject({
      ok: true,
    });
    expect((await lucky.read()).guests).toMatchObject([{ bus: false }, { bus: true }]);
    await early.answer(() => ({ ...yes, wedding: "No", bus: true }));
    expect((await lucky.read()).busSeatsLeft).toBe(47);
  });
});

describe("the barn", () => {
  beforeAll(async () => {
    const taken = await guest.run(() =>
      site.system.data.guests.count({ where: { wedding: "Yes" } }),
    );
    const many = await Promise.all([invite("Many", 60), invite("Others", 59 - taken)]);
    for (const household of many) await household.answer();
  });

  it("holds 120, and takes a household as a whole or not at all", async () => {
    const pair = await invite("Pair", 2);
    expect(await pair.answer()).toMatchObject({ code: "barn_full" });
    expect((await pair.read()).guests).toMatchObject([{ wedding: null }, { wedding: null }]);
    expect(await pair.answer((place) => ({ ...yes, wedding: place ? "Yes" : "No" }))).toMatchObject(
      { ok: true },
    );
    expect(await pair.answer((place) => ({ ...yes, wedding: place ? "No" : "Yes" }))).toMatchObject(
      { ok: true },
    );
    expect(
      await guest.run(() => site.system.data.guests.count({ where: { wedding: "Yes" } })),
    ).toBe(120);
  });
});
