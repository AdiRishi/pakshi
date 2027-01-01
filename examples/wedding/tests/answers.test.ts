import { describe, expect, it } from "vitest";

import { sendAnswers } from "../src/calls";
import { site } from "../src/site";
import { guest, invite, yes } from "./guests";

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

  it("keeps a household's new answers when someone submits an older copy", async () => {
    const pair = await invite("Patels", 2);
    const { version, guests } = await pair.read();
    await pair.answer((place) => ({ ...yes, bus: place === 0, allergies: place ? "Eggs" : "" }));

    const stale = await guest.run(() =>
      sendAnswers({
        token: pair.token,
        version,
        song: "The old choice",
        guests: guests.map(({ id, version }) => ({ guestId: id, version, ...yes })),
      }),
    );
    expect(stale).toMatchObject({ code: "condition" });
    expect(await pair.read()).toMatchObject({
      song: null,
      guests: [{ bus: true }, { allergies: "Eggs" }],
    });

    expect(
      await pair.answer((place) => ({ ...yes, allergies: place ? "Eggs" : "" })),
    ).toMatchObject({ ok: true });
    expect((await pair.read()).guests).toMatchObject([{ bus: false }, { allergies: "Eggs" }]);
  });

  it("keeps a guest's correction made by staff while the family was answering", async () => {
    const family = await invite("Singhs", 2);
    const { version, guests } = await family.read();
    const second = guests[1];
    expect.assert(second);
    await guest.run(() => site.system.data.guests.update(second.id, { allergies: "Milk" }));
    const answer = await guest.run(() =>
      sendAnswers({
        token: family.token,
        version,
        guests: guests.map(({ id, version }) => ({ guestId: id, version, ...yes })),
      }),
    );
    expect(answer).toMatchObject({ code: "condition" });
    expect((await family.read()).guests).toMatchObject([{ wedding: null }, { allergies: "Milk" }]);
  });

  it("refuses the whole reply if a guest has moved to a different household", async () => {
    const family = await invite("Patils", 2);
    const { version, guests } = await family.read();
    const second = guests[1];
    expect.assert(second);
    await guest.run(async () => {
      const other = await site.system.data.households.create({ name: "Kumars" });
      await site.system.data.guests.update(second.id, { householdId: other.id });
    });

    const answer = await guest.run(() =>
      sendAnswers({
        token: family.token,
        version,
        song: "Our song",
        guests: guests.map(({ id, version }) => ({ guestId: id, version, ...yes })),
      }),
    );
    expect(answer).toMatchObject({ code: "condition" });
    expect(await family.read()).toMatchObject({ song: null, guests: [{ wedding: null }] });
    expect(await family.answer()).toMatchObject({ ok: true });
  });

  it("can't answer for another household", async () => {
    const mine = await invite("Kowalskis", 1);
    const other = await invite("Frasers", 1);
    const { version } = await mine.read();
    const guests = (await other.read()).guests.map(({ id, version }) => ({
      guestId: id,
      version,
      ...yes,
    }));
    const answer = await guest.run(() => sendAnswers({ token: mine.token, version, guests }));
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
    const [lucky, waiting] = both[0]?.ok ? [one, two] : [two, one];
    expect((await waiting.read()).guests).toMatchObject([
      { wedding: null, bus: false },
      { wedding: null, bus: false },
    ]);
    expect((await lucky.read()).guests).toMatchObject([{ bus: true }, { bus: false }]);
    expect(await lucky.answer((place) => ({ ...yes, bus: place === 1 }))).toMatchObject({
      ok: true,
    });
    expect((await lucky.read()).guests).toMatchObject([{ bus: false }, { bus: true }]);
    await early.answer(() => ({ ...yes, wedding: "No", bus: true }));
    expect((await lucky.read()).busSeatsLeft).toBe(47);
  });
});
