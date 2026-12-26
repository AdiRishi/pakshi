import { notFound } from "@tanstack/react-router";

import { type Buyer, currencyOfVisitor, settleCurrency, type Pays } from "./buyers";
import { site } from "./site";

interface Module {
  lessons: readonly { id: string }[];
}

export const lessonsOf = <M extends Module>({ modules }: { modules: readonly M[] }) =>
  modules.flatMap(({ lessons }): readonly M["lessons"][number][] => lessons);

/** Their prices are in `currency`, or in rupees for whoever shows none. */
export async function listCourses(currency: Pays = "INR") {
  return await site.data.courses.all({ orderBy: { publishedAt: "asc" }, currency });
}

/** The courses that the visitor may open, because they paid or because Asha gave them. */
export async function listOpenCourses() {
  const courses = await listCourses();
  const open = await Promise.all(courses.map(({ id }) => site.access.has("courses", id)));
  return courses.filter((_, index) => open[index]);
}

const listProgress = async (courseId: string) => {
  if (!(await site.accounts.current())) return [];
  return await site.data.progress.all({
    where: { courseId },
    orderBy: { updatedAt: "desc" },
  });
};

/** The lesson to go on with: the last one that they opened, or the one after it if it is done. */
export function goOnWith<M extends Module>(
  course: { modules: readonly M[] },
  progress: readonly { lessonId: string; done: boolean }[],
) {
  const lessons = lessonsOf(course);
  const [last] = progress;
  const at = lessons.findIndex(({ id }) => id === last?.lessonId);
  return lessons[last?.done ? at + 1 : Math.max(at, 0)] ?? null;
}

export async function readCourse(slug: string) {
  const course = await site.data.courses.get({ slug }, { currency: await currencyOfVisitor() });
  if (!course) throw notFound();
  const [open, progress] = await Promise.all([
    site.access.has("courses", course.id),
    listProgress(course.id),
  ]);
  const done = new Set(progress.filter((lesson) => lesson.done).map(({ lessonId }) => lessonId));
  return {
    id: course.id,
    slug: course.slug,
    seo: course.seo,
    title: course.title,
    tamil: course.tamil,
    summary: course.summary,
    price: course.price.text,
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
  const options = { withPrivate: true, currency: await currencyOfVisitor() } as const;
  const course = await site.data.courses.get({ slug }, options);
  const lessons = course ? lessonsOf(course) : [];
  const at = lessons.findIndex(({ id }) => id === lessonId);
  const shown = lessons[at];
  if (!course || !shown) throw notFound();
  // Pakshi opens a course only as a whole, and a free lesson has its film for everybody.
  const free = shown.free && !course.opened;
  const whole = free ? await site.system.data.courses.get({ id: course.id }, options) : course;
  const lesson = whole?.opened && lessonsOf(whole).find(({ id }) => id === lessonId);
  if (!lesson)
    return {
      open: false as const,
      title: shown.title,
      course: course.title,
      price: course.price.text,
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
  const course = await site.data.courses.get({ id: courseId });
  const lesson = course && lessonsOf(course).find(({ id }) => id === lessonId);
  if (!lesson || !(await mayOpen(courseId, lesson))) throw notFound();
  await site.data.progress.upsert({ courseId, lessonId }, changes);
}

export async function buyCourse(buyer: Buyer, slug: string) {
  const paysIn = await settleCurrency(buyer);
  const course = await site.data.courses.get({ slug }, { currency: paysIn });
  if (!course) throw notFound();
  return site.payments.start({
    title: course.title,
    amount: course.price,
    opens: { courses: course.id },
    returnTo: `/courses/${slug}`,
  });
}
