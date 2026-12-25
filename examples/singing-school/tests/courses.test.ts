import { expect, it } from "vitest";

import { buyCourse, keepProgress, readCourse, readLesson } from "../src/courses";
import { startMembership } from "../src/membership";
import { site } from "../src/site";
import { openSchool } from "./school";

const { local, student } = await openSchool();

type Person = Awaited<ReturnType<typeof student>>;

const lessonsOf = async (person: Person, slug: string) => {
  const course = await person.run(() => readCourse(slug));
  const lessons = course.modules.flatMap((part) => part.lessons);
  return Promise.all(lessons.map(({ id }) => person.run(() => readLesson(slug, id))));
};
const openFor = async (person: Person, slug: string) =>
  (await lessonsOf(person, slug)).map(({ open }) => open);

it("shows the free lesson to everybody, and the rest to people who paid until a refund", async () => {
  const anu = await student("anu");
  const [free, locked] = await lessonsOf(anu, "first-steps");
  expect(free).toMatchObject({ open: true, next: { title: "Up the stairs" } });
  expect(locked).not.toHaveProperty("video");
  expect(JSON.stringify(free)).not.toContain("Up the stairs.mp4");

  const sale = await anu.run(() => buyCourse("first-steps"));
  await local.pay(sale.url);
  expect(await openFor(anu, "first-steps")).toEqual([true, true]);

  await local.refund(sale.id);
  expect(await openFor(anu, "first-steps")).toEqual([true, false]);
});

it("takes the price of a recent course off the first payment of a member", async () => {
  const bala = await student("bala", "GB");
  await local.pay((await bala.run(() => buyCourse("first-steps"))).url);
  await local.advance("10 days");
  await local.pay((await bala.run(() => startMembership("year"))).url);
  await local.pay((await bala.run(() => startMembership("month"))).url);

  const paid = await bala.run(() => Array.fromAsync(site.payments.all()));
  expect(paid.map(({ amount }) => amount.text)).toEqual(["£60.00", "£180.00"]);
  const [next] = await bala.run(() => site.payments.subscriptions());
  expect(next).toMatchObject({ every: "month", amount: { text: "£24.00" } });
});

it("closes the courses at the end of a membership, apart from those that somebody bought", async () => {
  const chitra = await student("chitra");
  await local.pay((await chitra.run(() => buyCourse("first-steps"))).url);
  await local.pay((await chitra.run(() => startMembership("month"))).url);
  await chitra.run(async () => {
    const [membership] = await site.payments.subscriptions();
    if (membership) await site.payments.cancel(membership.id);
  });
  await local.advance("27 days");
  expect(await openFor(chitra, "morning-songs")).toEqual([true, true]);
  await local.advance("5 days");
  expect(await openFor(chitra, "morning-songs")).toEqual([true, false]);
  expect(await openFor(chitra, "first-steps")).toEqual([true, true]);
});

it("asks for rupees in India and pounds elsewhere, and keeps to that when somebody travels", async () => {
  const priceFor = async (person: Person) =>
    (await person.run(() => readCourse("first-steps"))).price;
  expect(await priceFor(await student("dev", "MU"))).toBe("£60.00");
  const atHome = await student("esha", "IN");
  expect(await priceFor(atHome)).toBe("₹4,999");
  await atHome.run(() => buyCourse("first-steps"));
  expect(await priceFor(await student("esha", "CA"))).toBe("₹4,999");
});

it("goes on with the lesson after the last one that is done", async () => {
  const farah = await student("farah");
  await local.pay((await farah.run(() => buyCourse("first-steps"))).url);
  const course = await farah.run(() => readCourse("first-steps"));
  const [first, second] = course.modules.flatMap(({ lessons }) => lessons);
  const lesson = { courseId: course.id, lessonId: first?.id ?? "" };

  await farah.run(() => keepProgress({ ...lesson, seconds: 95 }));
  expect(await farah.run(() => readLesson("first-steps", lesson.lessonId))).toMatchObject({
    seconds: 95,
  });
  await farah.run(() => keepProgress({ ...lesson, done: true }));
  expect(await farah.run(() => readCourse("first-steps"))).toMatchObject({
    done: 1,
    goOn: { id: second?.id },
  });
});
