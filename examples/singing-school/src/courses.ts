import { notFound } from "@tanstack/react-router";
import type { RecordOf } from "pakshi";

import { currencyOfVisitor, priceOf, requireBuyer, sell } from "./buyers";
import { site } from "./site";

type Course = Pick<RecordOf<typeof site.data.courses>, "modules">;

const lessonsOf = ({ modules }: Course) => modules.flatMap(({ lessons }) => lessons);

const listProgress = async (courseId: string) => {
  if (!(await site.accounts.current())) return [];
  const { items } = await site.data.progress.mine.list({
    where: { courseId },
    orderBy: { updatedAt: "desc" },
    limit: 100,
  });
  return items;
};

/** The lesson to go on with: the last one that they opened, or the one after it if it is done. */
export function goOnWith(course: Course, progress: readonly { lessonId: string; done: boolean }[]) {
  const lessons = lessonsOf(course);
  const [last] = progress;
  const at = lessons.findIndex(({ id }) => id === last?.lessonId);
  return lessons[last?.done ? at + 1 : Math.max(at, 0)] ?? null;
}

export async function readCourse(slug: string) {
  const course = await site.data.courses.get({ slug });
  if (!course) throw notFound();
  const [open, progress, currency] = await Promise.all([
    site.access.has("courses", course.id),
    listProgress(course.id),
    currencyOfVisitor(),
  ]);
  const done = new Set(progress.filter((lesson) => lesson.done).map(({ lessonId }) => lessonId));
  return {
    id: course.id,
    slug: course.slug,
    seo: course.seo,
    title: course.title,
    tamil: course.tamil,
    summary: course.summary,
    price: priceOf(currency, course).text,
    open,
    started: progress.length > 0,
    done: done.size,
    total: lessonsOf(course).length,
    goOn: goOnWith(course, progress),
    modules: course.modules.map(({ id, title, lessons }) => ({
      id,
      title,
      lessons: lessons.map((lesson) => ({
        id: lesson.id,
        title: lesson.title,
        free: lesson.free,
        done: done.has(lesson.id),
      })),
    })),
  };
}

const mayOpen = async (courseId: string, lesson: { free: boolean }) =>
  lesson.free || site.access.has("courses", courseId);

export async function readLesson(slug: string, lessonId: string) {
  const course = await site.data.courses.get({ slug }, { withPrivate: true });
  const lessons = course ? lessonsOf(course) : [];
  const at = lessons.findIndex(({ id }) => id === lessonId);
  const lesson = course?.modules.flatMap((part) => part.lessons)[at];
  if (!course || !lesson) throw notFound();
  if (!(await mayOpen(course.id, lesson)))
    return {
      open: false as const,
      title: lesson.title,
      course: course.title,
      price: priceOf(await currencyOfVisitor(), course).text,
    };
  const next = lessons[at + 1];
  const stopped = (await listProgress(course.id)).find((entry) => entry.lessonId === lessonId);
  const { title, video, subtitles, notation, track, words } = lesson;
  return {
    open: true as const,
    courseId: course.id,
    course: course.title,
    title,
    video,
    subtitles,
    notation,
    track,
    words: words ?? [],
    seconds: stopped?.seconds ?? 0,
    done: stopped?.done ?? false,
    // Only these two: the lesson itself has its private files here.
    next: next ? { id: next.id, title: next.title } : null,
  };
}

/** Remembers where somebody stopped. Visitors without an account can watch, but nothing is kept. */
export async function keepProgress(practice: {
  courseId: string;
  lessonId: string;
  seconds?: number;
  done?: true;
}) {
  if (!(await site.accounts.current())) return;
  const { courseId, lessonId, ...changes } = practice;
  const course = await site.data.courses.get(courseId);
  const lesson = course && lessonsOf(course).find(({ id }) => id === lessonId);
  if (!lesson || !(await mayOpen(courseId, lesson))) throw notFound();
  await site.data.progress.mine.upsert({ courseId, lessonId }, changes);
}

export async function buyCourse(slug: string) {
  const { paysIn } = await requireBuyer();
  const course = await site.data.courses.get({ slug });
  if (!course) throw notFound();
  const returnTo = `/courses/${slug}` as const;
  if (await site.access.has("courses", course.id)) return { url: returnTo };
  return sell(
    () =>
      site.payments.start({
        title: course.title,
        amount: priceOf(paysIn, course),
        creates: { purchases: { courseId: course.id } },
        opens: { courses: course.id },
        returnTo,
      }),
    { duplicate: "You have bought this course already. Your payment may still be on its way." },
  );
}
