import { expect, it } from "vitest";

import { book, cancelVisit, join } from "../src/actions";
import { openClasses, openRoom } from "../src/pages";
import { inChennai, openSchool, placeAfter } from "./school";

const { local, student, publishClass } = await openSchool();
const timeZone = "America/Toronto";

it("returns a member's free place only for a cancellation at least a day ahead", async () => {
  const morning = await publishClass("Morning voices", "2026-12-05");
  const meera = await student("meera", "GB");
  await local.pay(placeAfter(await meera.run(() => join({ every: "month" }))));
  const bookFor = (who: string) => meera.run(() => book({ ...morning, who, timeZone }));
  const places = async () => (await meera.run(() => openClasses())).classes[0]?.freePlaces;
  const visits = async () => (await meera.run(() => openRoom({}))).visits;
  const cancel = async (who: string) => {
    const visit = (await visits()).find((place) => place.who === who);
    expect.assert(visit);
    expect(await meera.run(() => cancelVisit({ kind: "class", id: visit.id }))).toMatchObject({
      ok: true,
    });
  };

  expect(await places()).toBe(2);
  await bookFor("Meera");
  await bookFor("Anu");
  expect(await places()).toBe(0);
  expect(await bookFor("Kavi")).toMatchObject({ ok: true });
  expect((await visits()).map((visit) => visit.who).sort()).toEqual(["Anu", "Meera"]);

  await cancel("Anu");
  expect(await places()).toBe(1);
  await bookFor("Kavi");
  expect(await places()).toBe(0);

  await local.advance(inChennai("2026-12-05", "10:00"));
  await cancel("Kavi");
  expect(await places()).toBe(0);
  expect(await bookFor("Tara")).toMatchObject({ ok: true });
  expect(await visits()).toMatchObject([{ who: "Meera" }]);
});
