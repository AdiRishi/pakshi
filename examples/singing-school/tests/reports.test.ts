import { expect, it } from "vitest";

import { buy, join } from "../src/actions";
import { site } from "../src/site";
import { inChennai, openSchool, placeAfter } from "./school";

const { local, student } = await openSchool({ courses: true });

it("tells Asha on the first who came and went, what came in, and who has gone quiet", async () => {
  const [joins, stops, buys] = [
    await student("chitra"),
    await student("dev", "GB"),
    await student("esha"),
  ];
  await local.pay(placeAfter(await joins.run(() => join({ every: "year" }))));
  await local.pay(placeAfter(await stops.run(() => join({ every: "month" }))));
  await local.pay(placeAfter(await buys.run(() => buy({ slug: "first-steps" }))));
  const [month] = await stops.run(() => Array.fromAsync(site.payments.all()));
  expect.assert(month);
  await local.refund(month.id);

  await local.advance(inChennai("2027-01-01", "11:00"));
  const months = await local.report("months");
  expect(months.find((row) => row.month === "2026-12")).toMatchObject({
    came: 2,
    went: 1,
    rupeesIn: { currency: "INR", minorUnits: 1_999_900 },
    rupeesBack: { currency: "INR", minorUnits: 0 },
    poundsIn: { currency: "GBP", minorUnits: 2400 },
    poundsBack: { currency: "GBP", minorUnits: 2400 },
  });
  const emails = (await local.emails()).filter(({ subject }) => subject.includes("2026-12"));
  expect(emails).toHaveLength(2);
  const report = emails.find(({ subject }) => subject.includes("payments"));
  expect(report?.to).toBe("developer@example.com");
  expect(report?.text).toMatch(/2 came.*1 went/);
  expect(report?.text).toMatch(/₹19,999.*₹0/);
  expect(report?.text).toMatch(/£24\.00.*£24\.00/);
  expect(report?.text).not.toContain("@example.com");
  const practice = emails.find(({ subject }) => subject.includes("Practice"));
  expect(practice?.to).toBe("developer@example.com");
  expect(practice?.text).toContain("chitra@example.com");
  expect(practice?.text).not.toContain("dev@example.com");
  expect(practice?.text).not.toMatch(/[₹£]/);
}, 60_000);
