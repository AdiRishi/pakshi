import { expect, it } from "vitest";

import { findDesk } from "../src/server/people";
import { listSent } from "../src/server/referrals";
import { site } from "../src/site";
import { startFoodBank } from "./food-bank";

const bank = await startFoodBank();
const { local, run, send, newest, dayIn, school, practice } = bank;

it("sends at most 14 parcels with each van, also when two partners send the last one", async () => {
  const day = await dayIn(3);
  for (let sent = 0; sent < 27; sent++) expect(await send({ day, delivery: true })).toBeUndefined();
  const last = await Promise.all([
    send({ day, delivery: true }),
    send({ day, delivery: true }, practice),
  ]);
  expect(last.filter((answer) => answer === undefined)).toHaveLength(1);
  const count = (by: "Van 1" | "Van 2") =>
    run(() => site.data.referrals.count({ where: { by, day } }));
  expect([await count("Van 1"), await count("Van 2")]).toEqual([14, 14]);
});

it("asks staff before the seventh visit in half a year, whoever sends the family", async () => {
  for (let visit = 0; visit < 6; visit++) {
    await send(
      { phone: "+44 7700 900999", day: await dayIn(visit) },
      visit % 2 ? school : practice,
    );
    expect((await newest()).status).toBe("To pack");
  }
  expect(await send({ phone: "07700900999", day: await dayIn(6) })).toBeUndefined();
  const seventh = await newest();
  expect(seventh).toMatchObject({
    status: "Needs a yes",
    check: "This is visit 7 in half a year.",
  });
  const email = (await local.emails()).at(-1);
  expect(email?.text).toContain("visit 7");
  expect(email?.text).not.toContain("Pascoe");

  await local.press("referrals", "plan", seventh.id);
  expect((await newest()).status).toBe("To pack");
});

it("shows a partner only the families that it sent itself", async () => {
  await send({ name: "Kim Tamblyn", day: await dayIn(1) }, practice);
  const names = async (partner: string) =>
    (await run(() => listSent(partner))).map(({ name }) => name);
  expect(await names(practice)).toContain("Kim Tamblyn");
  expect(await names(school)).not.toContain("Kim Tamblyn");
});

it("lets in people whom staff invited, until staff stop their partner", async () => {
  await local.press("partners", "invite", school, { name: "Asha", email: "asha@example.com" });
  const asha = await local.visitor({ email: "asha@example.com" });
  expect(await asha.run(findDesk)).toMatchObject({
    warehouse: false,
    partner: { name: "Hill School" },
  });

  await run(() => site.data.partners.update(school, { active: false }));
  expect((await asha.run(findDesk)).partner).toBeNull();
});
