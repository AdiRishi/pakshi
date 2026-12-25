import { redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import type { Sale } from "./buyers";
import { buyTickets } from "./concerts";
import { buyCourse, keepProgress } from "./courses";
import { sendHomework } from "./homework";
import { chooseLetters } from "./letters";
import { startMembership } from "./membership";
import { site } from "./site";
import { bookLesson, bookPlace, cancelLesson, cancelPlace } from "./timetable";
import { isTimeZone } from "./when";

const goAndPay = (sale: Sale) => {
  if ("problem" in sale) return sale.problem;
  throw redirect({ href: sale.url });
};

const visit = z.object({
  starts: z.coerce.date(),
  who: z.string().trim().min(1).max(60),
  timeZone: z.string().refine(isTimeZone),
});

export const book = createServerFn({ method: "POST" })
  .validator((form: FormData) =>
    visit.extend({ classId: z.string() }).parse(Object.fromEntries(form)),
  )
  .handler(async ({ data }) => goAndPay(await bookPlace(data)));

export const bookAlone = createServerFn({ method: "POST" })
  .validator((form: FormData) => visit.parse(Object.fromEntries(form)))
  .handler(async ({ data }) => goAndPay(await bookLesson(data)));

export const cancelVisit = createServerFn({ method: "POST" })
  .validator(z.object({ kind: z.enum(["class", "lesson"]), id: z.string() }))
  .handler(({ data: { kind, id } }) => (kind === "class" ? cancelPlace(id) : cancelLesson(id)));

export const buy = createServerFn({ method: "POST" })
  .validator(z.object({ slug: z.string() }))
  .handler(async ({ data }) => goAndPay(await buyCourse(data.slug)));

export const join = createServerFn({ method: "POST" })
  .validator(z.object({ every: z.enum(["month", "year"]) }))
  .handler(async ({ data }) => {
    throw redirect({ href: (await startMembership(data.every)).url });
  });

const seats = z.object({
  slug: z.string(),
  names: z.array(z.string().trim().min(1).max(80)).min(1).max(8),
  email: z.email().toLowerCase(),
});

export const buySeats = createServerFn({ method: "POST" })
  .validator((form: FormData) =>
    seats.parse({ ...Object.fromEntries(form), names: form.getAll("name") }),
  )
  .handler(async ({ data }) => goAndPay(await buyTickets(data)));

export const practise = createServerFn({ method: "POST" })
  .validator(
    z.object({
      courseId: z.string(),
      lessonId: z.string(),
      seconds: z.number().int().min(0).optional(),
      done: z.literal(true).optional(),
    }),
  )
  .handler(({ data }) => keepProgress(data));

const homework = z.object({
  who: z.string().trim().min(1).max(60),
  note: z.string().trim().max(1000),
  recording: z.file(),
});

export const send = createServerFn({ method: "POST" })
  .validator((form: FormData) => homework.parse(Object.fromEntries(form)))
  .handler(({ data }) => sendHomework(data));

export const chooseByLink = createServerFn({ method: "POST" })
  .validator(z.object({ token: z.string(), wantsLetters: z.boolean() }))
  .handler(({ data }) => chooseLetters(data.token, data.wantsLetters));

export const chooseInRoom = createServerFn({ method: "POST" })
  .validator(z.object({ wantsLetters: z.boolean() }))
  .handler(async ({ data }) => {
    const { items } = await site.data.students.mine.list();
    for (const { id } of items) await site.data.students.mine.update(id, data);
  });
