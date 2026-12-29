import { startTestSite } from "pakshi/testing";
import { afterAll, expect, it } from "vitest";

import { cancelStay, openStation, reserveBunks } from "../src/pages";
import { site } from "../src/site";

const local = await startTestSite(site, { now: "2027-03-27" });
afterAll(() => local.stop());

const volunteer = (name: string) =>
  local.visitor({ name, email: `${name.toLowerCase()}@example.com` });
const guest = await local.visitor();

async function freeBunks(fortnight = 0) {
  const { nights } = await guest.run(() => openStation({ fortnight }));
  return nights.map(({ left }) => left);
}

it("gives the last bunk to one of two volunteers whose stays overlap", async () => {
  const [ada, jo, bea, sam] = await Promise.all(["Ada", "Jo", "Bea", "Sam"].map(volunteer));
  expect.assert(ada && jo && bea && sam);
  await ada.run(() => reserveBunks({ arrival: "2027-03-27", departure: "2027-03-30", bunks: 4 }));
  await jo.run(() => reserveBunks({ arrival: "2027-03-28", departure: "2027-03-30", bunks: 1 }));

  const answers = await Promise.all([
    bea.run(() => reserveBunks({ arrival: "2027-03-28", departure: "2027-03-31", bunks: 1 })),
    sam.run(() => reserveBunks({ arrival: "2027-03-29", departure: "2027-03-31", bunks: 1 })),
  ]);

  expect(answers.map((answer) => (answer.ok ? "booked" : answer.code)).sort()).toEqual([
    "booked",
    "full",
  ]);
  expect((await freeBunks()).slice(0, 5)).toEqual(
    answers[0]?.ok ? [2, 0, 0, 5, 6] : [2, 1, 0, 5, 6],
  );
});

it("lets the next group in on the day the last one leaves", async () => {
  const mara = await volunteer("Mara");
  const tess = await volunteer("Tess");
  const wren = await volunteer("Wren");

  expect(
    await mara.run(() =>
      reserveBunks({ arrival: "2027-04-10", departure: "2027-04-11", bunks: 4 }),
    ),
  ).toMatchObject({ ok: true });
  expect(
    await tess.run(() =>
      reserveBunks({ arrival: "2027-04-11", departure: "2027-04-12", bunks: 4 }),
    ),
  ).toMatchObject({ ok: true });
  expect(
    await wren.run(() =>
      reserveBunks({ arrival: "2027-04-10", departure: "2027-04-12", bunks: 2 }),
    ),
  ).toMatchObject({ ok: true });
  expect((await freeBunks(1)).slice(0, 3)).toEqual([0, 0, 6]);
});

it("shows a stay only to its volunteer, who alone can give the bunks back", async () => {
  const owner = await volunteer("Orla");
  const other = await volunteer("Kit");
  const stay = { arrival: "2027-04-24", departure: "2027-04-26", bunks: 3 };
  const open = () => openStation({ fortnight: 2 });

  await owner.run(() => reserveBunks(stay));
  const { stays, nights } = await owner.run(open);
  expect(stays).toMatchObject([stay]);
  expect(nights.slice(0, 3)).toMatchObject([
    { left: 3, yours: 3 },
    { left: 3, yours: 3 },
    { left: 6, yours: 0 },
  ]);
  const id = stays[0]?.id ?? "";

  for (const visitor of [other, guest]) {
    const seen = await visitor.run(open);
    expect(seen.stays).toEqual([]);
    expect(seen.nights[0]).toMatchObject({ left: 3, yours: 0 });
    expect(JSON.stringify(seen)).not.toContain("Orla");
    expect(await visitor.run(() => site.data.stays.get({ id }))).toBeNull();
  }
  expect(await other.run(() => cancelStay({ id }))).toMatchObject({ code: "not_found" });
  expect(await guest.run(() => cancelStay({ id }))).toMatchObject({ code: "sign_in" });
  expect((await freeBunks(2)).slice(0, 2)).toEqual([3, 3]);

  expect(await owner.run(() => cancelStay({ id }))).toMatchObject({ ok: true });
  expect((await freeBunks(2)).slice(0, 2)).toEqual([6, 6]);
  expect(await owner.run(() => cancelStay({ id }))).toMatchObject({ code: "condition" });
});

it("refuses guests, past dates, empty stays, dates past the chart and more than four bunks", async () => {
  const eden = await volunteer("Eden");
  const stay = { arrival: "2027-05-08", departure: "2027-05-09", bunks: 1 };

  expect(await guest.run(() => reserveBunks(stay))).toMatchObject({ code: "sign_in" });
  expect(await eden.run(() => reserveBunks({ ...stay, arrival: "2027-03-26" }))).toMatchObject({
    code: "past",
  });
  expect(await eden.run(() => reserveBunks({ ...stay, departure: stay.arrival }))).toMatchObject({
    code: "dates",
  });
  expect(await eden.run(() => reserveBunks({ ...stay, departure: "2028-03-26" }))).toMatchObject({
    code: "too_far",
  });
  for (const bunks of [0, 1.5, 5])
    expect(await eden.run(() => reserveBunks({ ...stay, bunks }))).toMatchObject({ ok: false });

  expect((await freeBunks(3))[0]).toBe(6);
});
