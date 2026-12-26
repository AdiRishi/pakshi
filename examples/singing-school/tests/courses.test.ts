import { expect, it } from "vitest";

import { buy, finishLesson, join, notePlace } from "../src/actions";
import { readCourse, readLesson } from "../src/courses";
import { site } from "../src/site";
import { openSchool, placeAfter } from "./school";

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

  await local.pay(placeAfter(await anu.run(() => buy({ slug: "first-steps" }))));
  expect(await openFor(anu, "first-steps")).toEqual([true, true]);

  const [paid] = await anu.run(() => Array.fromAsync(site.payments.all()));
  await local.refund(paid?.id ?? "");
  expect(await openFor(anu, "first-steps")).toEqual([true, false]);
});

it("takes the price of a recent course off the first payment of a member", async () => {
  const bala = await student("bala", "GB");
  await local.pay(placeAfter(await bala.run(() => buy({ slug: "first-steps" }))));
  await local.advance("10 days");
  await local.pay(placeAfter(await bala.run(() => join({ every: "year" }))));
  await local.pay(placeAfter(await bala.run(() => join({ every: "month" }))));

  const paid = await bala.run(() => Array.fromAsync(site.payments.all()));
  expect(paid.map(({ amount }) => amount.text)).toEqual(["£60.00", "£180.00"]);
  const [next] = await bala.run(() => site.payments.subscriptions());
  expect(next).toMatchObject({ every: "month", amount: { text: "£24.00" } });
});

it("closes the courses at the end of a membership, apart from those that somebody bought", async () => {
  const chitra = await student("chitra");
  await local.pay(placeAfter(await chitra.run(() => buy({ slug: "first-steps" }))));
  await local.pay(placeAfter(await chitra.run(() => join({ every: "month" }))));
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
  await atHome.run(() => buy({ slug: "first-steps" }));
  expect(await priceFor(await student("esha", "CA"))).toBe("₹4,999");
});

it("goes on with the lesson after the last one that is done", async () => {
  const farah = await student("farah");
  await local.pay(placeAfter(await farah.run(() => buy({ slug: "first-steps" }))));
  const course = await farah.run(() => readCourse("first-steps"));
  const [first, second] = course.modules.flatMap(({ lessons }) => lessons);
  const lesson = { courseId: course.id, lessonId: first?.id ?? "" };

  await farah.run(() => notePlace({ ...lesson, seconds: 95 }));
  expect(await farah.run(() => readLesson("first-steps", lesson.lessonId))).toMatchObject({
    seconds: 95,
  });
  await farah.run(() => finishLesson(lesson));
  expect(await farah.run(() => readCourse("first-steps"))).toMatchObject({
    done: 1,
    goOn: { id: second?.id },
  });
});
