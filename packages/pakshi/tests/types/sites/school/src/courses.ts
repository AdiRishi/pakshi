import { notFound, redirect } from "@tanstack/react-router";
import { action, field, go, query } from "pakshi";

import { site } from "./site";

export const listCourses = query(async () => {
  const courses = await site.data.courses.all({ orderBy: { title: "asc" } });
  return courses.map(({ id, slug, title, summary, price }) => ({
    id,
    slug,
    title,
    summary,
    price: price.text,
  }));
});

export const openCourse = query({
  input: { slug: field.text() },
  run: async ({ input: { slug } }) => {
    const course = await site.data.courses.get({ slug });
    if (!course) return notFound();
    const account = await site.accounts.current();
    const open = await site.access.has("courses", course.id);
    const finished = account ? await finishedIn(course.id) : [];
    const lessons = course.modules.flatMap((module) => module.lessons);
    const next = lessons.find((lesson) => !finished.includes(lesson.id));
    return { course, open, finished, total: lessons.length, next: next?.id ?? null };
  },
});

async function finishedIn(courseId: string) {
  const { items } = await site.data.finishedLessons.list({ where: { courseId }, limit: 100 });
  return items.map(({ lesson }) => lesson);
}

const lessonOf = { slug: field.text(), lessonId: field.text() };

export const openLesson = query({
  input: lessonOf,
  run: async ({ input }) => {
    const { course, lesson, isOpen } = await findLesson(input);
    if (!isOpen) throw redirect({ to: "/courses/$slug", params: { slug: course.slug } });
    return { course: { id: course.id, title: course.title, slug: course.slug }, lesson };
  },
});

export const finishLesson = action({
  signedIn: true,
  input: lessonOf,
  run: async ({ input, refuse }) => {
    const { course, lesson, isOpen } = await findLesson(input);
    if (!isOpen) return refuse("not_found");
    await site.data.finishedLessons.upsert({ lesson: lesson.id }, { courseId: course.id });
    return go(`/courses/${course.slug}`);
  },
});

/** The first lesson is free. The others need access to the course. */
async function findLesson({ slug, lessonId }: { slug: string; lessonId: string }) {
  const course = await site.system.data.courses.get({ slug }, { withPrivate: true });
  const lessons = course?.modules.flatMap((module) => module.lessons) ?? [];
  const lesson = lessons.find(({ id }) => id === lessonId);
  if (!course || !lesson) throw notFound();
  const isOpen = lesson === lessons[0] || (await site.access.has("courses", course.id));
  return { course, lesson, isOpen };
}
