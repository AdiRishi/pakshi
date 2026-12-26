import { createFileRoute, Link } from "@tanstack/react-router";
import { ActionForm, Image } from "pakshi/react";

import { buyCourse } from "../buying";
import { openCourse } from "../courses";

export const Route = createFileRoute("/courses/$slug/")({
  loader: ({ params }) => openCourse(params),
  component: CoursePage,
});

function CoursePage() {
  const { course, open, finished, total, next } = Route.useLoaderData();
  const { slug } = course;
  return (
    <main>
      <h1>{course.title}</h1>
      {course.cover && <Image image={course.cover} />}
      <p>{course.summary}</p>
      {open ? (
        <>
          <progress value={finished.length} max={total} />
          {next && (
            <Link to="/courses/$slug/$lessonId" params={{ slug, lessonId: next }}>
              {finished.length ? "Continue" : "Start"}
            </Link>
          )}
        </>
      ) : (
        <ActionForm action={buyCourse} values={{ slug }}>
          {(form) => <button disabled={form.pending}>Buy for {course.price.text}</button>}
        </ActionForm>
      )}
      {course.modules.map((module, first) => (
        <section key={module.id}>
          <h2>{module.title}</h2>
          <ol>
            {module.lessons.map((lesson, index) => (
              <li key={lesson.id}>
                {open || (first === 0 && index === 0) ? (
                  <Link to="/courses/$slug/$lessonId" params={{ slug, lessonId: lesson.id }}>
                    {lesson.title}
                  </Link>
                ) : (
                  lesson.title
                )}
                {finished.includes(lesson.id) && " ✓"}
              </li>
            ))}
          </ol>
        </section>
      ))}
    </main>
  );
}
