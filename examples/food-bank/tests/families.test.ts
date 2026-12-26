import { expect, it } from "vitest";

import { openPartner } from "../src/functions/partners";
import { site } from "../src/site";
import { startFoodBank } from "./food-bank";

const { local, run, asha, ben, sendFamily, newest } = await startFoodBank();

it("sends at most 14 parcels with each van, also when two partners send the last one", async () => {
  const day = "2027-01-07";
  for (let sent = 0; sent < 27; sent++)
    expect(await sendFamily({ day, how: "delivery" })).toMatchObject({ ok: true });
  const last = await Promise.all([
    sendFamily({ day, how: "delivery" }),
    sendFamily({ day, how: "delivery" }, ben),
  ]);
  expect(last.map((answer) => (answer.ok ? "sent" : answer.code)).sort()).toEqual(["full", "sent"]);
  const count = (by: "Van 1" | "Van 2") =>
    run(() => site.system.data.referrals.count({ where: { by, day } }));
  expect([await count("Van 1"), await count("Van 2")]).toEqual([14, 14]);
});

it("asks staff before the seventh visit in half a year, whoever sends the family", async () => {
  for (let visit = 0; visit < 6; visit++) {
    const day = `2027-01-0${4 + visit}`;
    await sendFamily({ phone: "+44 7700 900999", day }, visit % 2 ? asha : ben);
    expect((await newest()).status).toBe("To pack");
  }
  await sendFamily({ phone: "07700900999", day: "2027-01-10" });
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
  await sendFamily({ name: "Kim Tamblyn", day: "2027-01-05" }, ben);
  const names = async (colleague: typeof asha) =>
    (await colleague.run(() => openPartner())).sent.map(({ name }) => name);
  expect(await names(ben)).toContain("Kim Tamblyn");
  expect(await names(asha)).not.toContain("Kim Tamblyn");
});

it("says beside each input what it can't read, all at once", async () => {
  const answer = await sendFamily({ phone: "07700 900", postcode: "PL18", ages: "3 and 19" });
  expect(answer).toMatchObject({
    fields: {
      phone: "Write the whole number, such as 07700 900123.",
      postcode: "Write the whole postcode, such as PL18 9AB.",
      ages: "Count everybody of 18 or more as an adult.",
    },
  });
});
