import { expect, it } from "vitest";

import { buyCourse, keepProgress, readCourse, readLesson } from "../src/courses";
import { startMembership } from "../src/membership";
import { site } from "../src/site";
import { openSchool, payAt } from "./school";

const { local, student } = await openSchool();

const lessonsFor = async (person: Awaited<ReturnType<typeof student>>) => {
  const course = await person.run(() => readCourse("first-steps"));
  const lessons = course.modules.flatMap((part) => part.lessons);
  return Promise.all(lessons.map(({ id }) => person.run(() => readLesson("first-steps", id))));
};
const openedBy = async (person: Awaited<ReturnType<typeof student>>) =>
  (await lessonsFor(person)).map(({ open }) => open);

it("shows the free lesson to everybody, and the rest to people who paid until a refund", async () => {
  const anu = await student("anu");
  const [free, locked] = await lessonsFor(anu);
  expect(free).toMatchObject({ open: true, next: { title: "Up the stairs" } });
  expect(locked).not.toHaveProperty("video");
  expect(JSON.stringify(free)).not.toContain("Up the stairs.mp4");

  await local.pay(payAt(await anu.run(() => buyCourse("first-steps"))));
  expect(await openedBy(anu)).toEqual([true, true]);

  const { items } = await anu.run(() => site.data.purchases.mine.list());
  await local.refund(items[0]?.paymentId ?? "");
  expect(await openedBy(anu)).toEqual([true, false]);
});

it("gives a new member the price of a recent course back, and keeps everything open until the end", async () => {
  const bala = await student("bala", "GBP");
  await local.pay(payAt(await bala.run(() => buyCourse("first-steps"))));
  await local.advance("10 days");
  await local.pay((await bala.run(() => startMembership("month"))).url);
  const back = (await local.emails()).filter(
    ({ to, subject }) =>
      to === "bala@example.com" && subject === "Your money goes back: First steps",
  );
  expect(back).toHaveLength(1);
  expect(await openedBy(bala)).toEqual([true, true]);

  await bala.run(async () => {
    const [membership] = await site.payments.subscriptions();
    if (membership) await site.payments.cancel(membership.id);
  });
  await local.advance("20 days");
  expect(await openedBy(bala)).toEqual([true, true]);
  await local.advance("15 days");
  expect(await openedBy(bala)).toEqual([true, false]);
});

it("goes on with the lesson after the last one that is done", async () => {
  const esha = await student("esha");
  await local.pay(payAt(await esha.run(() => buyCourse("first-steps"))));
  const course = await esha.run(() => readCourse("first-steps"));
  const [first, second] = course.modules.flatMap(({ lessons }) => lessons);
  const lesson = { courseId: course.id, lessonId: first?.id ?? "" };

  await esha.run(() => keepProgress({ ...lesson, seconds: 95 }));
  expect(await esha.run(() => readLesson("first-steps", lesson.lessonId))).toMatchObject({
    seconds: 95,
  });
  await esha.run(() => keepProgress({ ...lesson, done: true }));
  expect(await esha.run(() => readCourse("first-steps"))).toMatchObject({
    done: 1,
    goOn: { id: second?.id },
  });
});
