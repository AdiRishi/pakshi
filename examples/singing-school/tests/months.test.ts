import { expect, it } from "vitest";

import { buyCourse } from "../src/courses";
import { chooseLetters } from "../src/letters";
import { startMembership } from "../src/membership";
import { site } from "../src/site";
import { openSchool, payAt } from "./school";

const { local, student, visitor } = await openSchool();

const sentTo = async (subject: string) =>
  (await local.emails()).filter((email) => email.subject === subject).map(({ to }) => to);

it("sends a letter once to each student who wants it", async () => {
  const [anu] = [await student("anu"), await student("bala")];
  const { items } = await anu.run(() => site.data.students.mine.list({ withPrivate: true }));
  await visitor.run(() => chooseLetters(items[0]?.link.token ?? "", false));

  const letter = await visitor.run(() =>
    site.data.letters.create({ subject: "The jasmine is out", text: "And so are the crows." }),
  );
  await local.press("letters", "send", letter.id);
  await local.advance("1 hours");
  expect(await sentTo("The jasmine is out")).toEqual(["bala@example.com"]);
});

it("tells Asha on the first who came and went, what came in, and who has gone quiet", async () => {
  // The second of a month, so that everything below happens in one month.
  await local.advance(new Date("2027-03-02T06:00:00Z"));
  const [came, stops, buys] = [
    await student("chitra"),
    await student("dev", "GBP"),
    await student("esha"),
  ];
  await local.pay((await came.run(() => startMembership("year"))).url);
  const month = await stops.run(() => startMembership("month"));
  await local.pay(month.url);
  await local.pay(payAt(await buys.run(() => buyCourse("first-steps"))));
  await local.refund(month.id);

  await local.advance(new Date("2027-04-01T06:00:00Z"));
  const report = (await local.emails()).findLast(({ subject }) => subject.endsWith("2027-03"));
  expect(report?.text).toContain("Members: 2 came, 1 went.");
  expect(report?.text).toContain("In rupees: ₹19,999 came in, ₹0 went back.");
  expect(report?.text).toContain("In pounds: £24.00 came in, £24.00 went back.");
  expect(report?.text).toContain("chitra@example.com, never so far");
  expect(report?.text).not.toContain("dev@example.com");
}, 60_000);
