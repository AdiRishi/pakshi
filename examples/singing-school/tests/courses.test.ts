import { expect, it } from "vitest";

import { buy, finishLesson, join, notePlace } from "../src/actions";
import { openCourse, openLesson } from "../src/pages";
import { site } from "../src/site";
import { openSchool, placeAfter } from "./school";

const { local, student, visitor } = await openSchool({ courses: true });

type Person = Awaited<ReturnType<typeof student>>;

const lessonsOf = async (person: Person, slug: string) => {
  const course = await person.run(() => openCourse({ slug }));
  const lessons = course.modules.flatMap((part) => part.lessons);
  return Promise.all(lessons.map(({ id }) => person.run(() => openLesson({ slug, lessonId: id }))));
};
const openFor = async (person: Person, slug: string) =>
  (await lessonsOf(person, slug)).map(({ open }) => open);

it("shows the free lesson to everybody, and the rest to people who paid until a refund", async () => {
  const anu = await student("anu");
  const [free, locked] = await lessonsOf(visitor, "first-steps");
  expect.assert(free?.open);
  expect(free.next).toEqual({ id: expect.any(String), title: "Up the stairs" });
  expect(locked).toMatchObject({ open: false });
  expect(locked).not.toHaveProperty("video");

  const checkout = placeAfter(await anu.run(() => buy({ slug: "first-steps" })));
  expect(await openFor(anu, "first-steps")).toEqual([true, false]);
  await local.pay(checkout);
  const [, lesson] = await lessonsOf(anu, "first-steps");
  expect.assert(lesson?.open);
  const video = await anu.fetch(lesson.video.url);
  expect(await video.text()).toBe("Up the stairs.mp4");

  const [paid] = await anu.run(() => Array.fromAsync(site.payments.all()));
  expect.assert(paid);
  await local.refund(paid.id);
  expect(await openFor(anu, "first-steps")).toEqual([true, false]);
  expect((await anu.fetch(lesson.video.url)).ok).toBe(false);
});

it("closes the courses at the end of a membership, apart from those that somebody bought", async () => {
  const chitra = await student("chitra");
  await local.pay(placeAfter(await chitra.run(() => buy({ slug: "first-steps" }))));
  await local.pay(placeAfter(await chitra.run(() => join({ every: "month" }))));
  await chitra.run(async () => {
    const [membership] = await site.payments.subscriptions();
    expect.assert(membership);
    await site.payments.cancel(membership.id);
  });
  await local.advance("27 days");
  expect(await openFor(chitra, "morning-songs")).toEqual([true, true]);
  await local.advance("5 days");
  expect(await openFor(chitra, "morning-songs")).toEqual([true, false]);
  expect(await openFor(chitra, "first-steps")).toEqual([true, true]);
});

it("asks for rupees in India and pounds elsewhere, and keeps to that when somebody travels", async () => {
  const priceFor = async (person: Person) =>
    (await person.run(() => openCourse({ slug: "first-steps" }))).price;
  expect(await priceFor(await student("dev", "MU"))).toBe("£60.00");
  const atHome = await student("esha", "IN");
  expect(await priceFor(atHome)).toBe("₹4,999");
  await local.pay(placeAfter(await atHome.run(() => buy({ slug: "first-steps" }))));
  expect(await atHome.run(() => Array.fromAsync(site.payments.all()))).toMatchObject([
    { amount: { currency: "INR", minorUnits: 499_900 } },
  ]);
  expect(await priceFor(await student("esha", "CA"))).toBe("₹4,999");
});

it("goes on with the lesson after the last one that is done", async () => {
  const farah = await student("farah");
  await local.pay(placeAfter(await farah.run(() => buy({ slug: "first-steps" }))));
  const course = await farah.run(() => openCourse({ slug: "first-steps" }));
  const [first, second] = course.modules.flatMap(({ lessons }) => lessons);
  expect.assert(first && second);
  const lesson = { courseId: course.id, lessonId: first.id };

  await farah.run(() => notePlace({ ...lesson, seconds: 95 }));
  expect(
    await farah.run(() => openLesson({ slug: "first-steps", lessonId: lesson.lessonId })),
  ).toMatchObject({
    seconds: 95,
  });
  await farah.run(() => finishLesson(lesson));
  expect(await farah.run(() => openCourse({ slug: "first-steps" }))).toMatchObject({
    done: 1,
    goOn: { id: second.id },
  });
});
