import { expect, it } from "vitest";

import { buy, join } from "../src/actions";
import { site } from "../src/site";
import { inChennai, openSchool, placeAfter } from "./school";

const { local, student } = await openSchool();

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
  await local.refund(month?.id ?? "");

  await local.advance(inChennai("2027-01-01", "11:00"));
  const emails = await local.emails();
  const report = emails.find(({ subject }) => subject === "Membership and payments in 2026-12");
  expect(report?.text).toContain("Members: 2 came, 1 went.");
  expect(report?.text).toContain("In rupees: ₹19,999 came in, ₹0 went back.");
  expect(report?.text).toContain("In pounds: £24.00 came in, £24.00 went back.");
  expect(report?.text).not.toContain("chitra@example.com");
  const practice = emails.find(({ subject }) => subject === "Practice in 2026-12");
  expect(practice?.text).toContain("chitra@example.com, never so far");
  expect(practice?.text).not.toContain("dev@example.com");
  expect(practice?.text).not.toContain("₹19,999");
}, 60_000);
