import { action, field } from "pakshi";

import { buyTickets } from "./concerts";
import { buyCourse, keepProgress } from "./courses";
import { isStudent, sendHomework } from "./homework";
import { chooseLetters } from "./letters";
import { startMembership } from "./membership";
import { bookLesson, bookPlace, cancelLesson, cancelPlace } from "./timetable";
import { isTimeZone } from "./when";

const cannot_pay = "I can’t take your money here yet. Write to me, and we find another way.";
const visit = {
  starts: field.datetime(),
  who: field.text({ maxLength: 60 }),
  timeZone: field.text(),
};

export const book = action({
  signedIn: true,
  input: { ...visit, classId: field.text() },
  refusals: {
    cannot_pay,
    closed: "This class isn’t open any more. Choose another day.",
    full: "The last place has just gone. Choose another day.",
    duplicate: "This name has a place in this class already.",
  },
  run: async ({ input, account, refuse }) =>
    (isTimeZone(input.timeZone) && (await bookPlace(account, input))) || refuse("closed"),
});

const taken = "Somebody has just taken this time. Choose another one.";
export const bookAlone = action({
  signedIn: true,
  input: visit,
  refusals: { cannot_pay, taken, full: taken },
  run: async ({ input, account, refuse }) =>
    (isTimeZone(input.timeZone) && (await bookLesson(account, input))) || refuse("taken"),
});

export const cancelVisit = action({
  signedIn: true,
  input: { kind: field.select({ options: ["class", "lesson"] }), id: field.text() },
  run: ({ input: { kind, id } }) => (kind === "class" ? cancelPlace(id) : cancelLesson(id)),
});

export const buy = action({
  signedIn: true,
  input: { slug: field.text() },
  refusals: { cannot_pay },
  run: ({ input, account }) => buyCourse(account, input.slug),
});

export const join = action({
  signedIn: true,
  input: { every: field.select({ options: ["month", "year"] }) },
  refusals: { cannot_pay },
  run: ({ input, account }) => startMembership(account, input.every),
});

export const buySeats = action({
  input: {
    slug: field.text(),
    seats: field.list({ fields: { name: field.text({ maxLength: 80 }) }, max: 8 }),
    email: field.text({ format: "email" }),
  },
  refusals: { cannot_pay, full: "There aren’t that many seats left." },
  run: ({ input: { slug, seats, email } }) =>
    buyTickets(
      slug,
      seats.map(({ name }) => name),
      email,
    ),
});

const lesson = { courseId: field.text(), lessonId: field.text() };

/** Runs again and again while somebody watches, and the page shows nothing of it. */
export const notePlace = action({
  input: { ...lesson, seconds: field.number({ min: 0, optional: true }) },
  refresh: false,
  run: ({ input: { seconds, ...where } }) =>
    keepProgress({ ...where, ...(seconds !== null && { seconds }) }),
});

export const finishLesson = action({
  input: lesson,
  run: ({ input }) => keepProgress({ ...input, seconds: 0, done: true }),
});

export const send = action({
  signedIn: true,
  input: {
    who: field.text({ maxLength: 60 }),
    note: field.text({ optional: true, maxLength: 1000 }),
    recording: field.file(),
  },
  refusals: {
    not_a_student: "Homework is for students. Book a class or start a course first.",
    too_many: "Ten recordings in one day! Rest your voice, and send me more tomorrow.",
  },
  limit: { times: 10, per: "day" },
  run: async ({ input, refuse }) => {
    if (!(await isStudent())) return refuse("not_a_student");
    await sendHomework(input);
  },
});

/** The link in the letter is enough, so nobody has to sign in. It says what holds from now on. */
export const chooseByLink = action({
  input: { token: field.text(), wantsLetters: field.boolean() },
  run: async ({ input: { token, wantsLetters }, refuse }) =>
    (await chooseLetters(token, wantsLetters)) ? wantsLetters : refuse("not_found"),
});
