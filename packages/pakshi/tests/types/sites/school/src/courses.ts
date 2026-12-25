import { notFound, redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { site } from "./site";

export const listCourses = createServerFn().handler(async () => {
  const { items } = await site.data.courses.list({ orderBy: { title: "asc" } });
  return items.map(({ id, slug, title, summary, price }) => ({
    id,
    slug,
    title,
    summary,
    price: price.text,
  }));
});

export const openCourse = createServerFn()
  .validator(z.object({ slug: z.string() }))
  .handler(async ({ data: { slug } }) => {
    const course = await site.data.courses.get({ slug });
    if (!course) throw notFound();
    const account = await site.accounts.current();
    const open = await site.access.has("courses", course.id);
    const finished = account ? await finishedIn(course.id) : [];
    const lessons = course.modules.flatMap((module) => module.lessons);
    const next = lessons.find((lesson) => !finished.includes(lesson.id));
    return { course, open, finished, total: lessons.length, next: next?.id ?? null };
  });

async function finishedIn(courseId: string) {
  const { items } = await site.data.finishedLessons.mine.list({ where: { courseId }, limit: 100 });
  return items.map(({ lesson }) => lesson);
}

export const openLesson = createServerFn()
  .validator(z.object({ slug: z.string(), lessonId: z.string() }))
  .handler(async ({ data }) => {
    const { course, lesson } = await findLesson(data);
    return { course: { id: course.id, title: course.title, slug: course.slug }, lesson };
  });

export const finishLesson = createServerFn({ method: "POST" })
  .validator(z.object({ slug: z.string(), lessonId: z.string() }))
  .handler(async ({ data }) => {
    const { course, lesson } = await findLesson(data);
    await site.data.finishedLessons.mine.upsert({ lesson: lesson.id }, { courseId: course.id });
    throw redirect({ to: "/courses/$slug", params: { slug: course.slug } });
  });

/** The first lesson is free. The others need access to the course. */
async function findLesson({ slug, lessonId }: { slug: string; lessonId: string }) {
  const course = await site.data.courses.get({ slug }, { withPrivate: true });
  const lessons = course?.modules.flatMap((module) => module.lessons) ?? [];
  const lesson = lessons.find(({ id }) => id === lessonId);
  if (!course || !lesson) throw notFound();
  if (lesson !== lessons[0] && !(await site.access.has("courses", course.id)))
    throw redirect({ to: "/courses/$slug", params: { slug } });
  return { course, lesson };
}
