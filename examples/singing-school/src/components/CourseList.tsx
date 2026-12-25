import { Link } from "@tanstack/react-router";

import type { openCourses } from "../pages";

type Courses = Awaited<ReturnType<typeof openCourses>>;

/** Tamil on the left and English on the right, as in Asha's notebook. */
export const CourseList = ({ courses }: { courses: Courses }) =>
  courses.length ? (
    <ul className="border-ink/20 divide-ink/20 divide-y border-y">
      {courses.map(({ id, slug, title, tamil, summary, price, lessons, free }) => (
        <li key={id}>
          <Link
            to="/courses/$slug"
            params={{ slug }}
            className="group grid gap-x-10 gap-y-2 py-7 lg:grid-cols-[1fr_2fr]"
          >
            <span className="font-song text-floor text-4xl leading-tight font-bold" lang="ta">
              {tamil}
            </span>
            <span className="grid gap-2">
              <span className="font-song text-3xl leading-tight font-semibold group-hover:underline group-hover:decoration-2 group-hover:underline-offset-4">
                {title}
              </span>
              <span className="max-w-prose">{summary}</span>
              <span className="text-leaf">
                {lessons} {lessons === 1 ? "lesson" : "lessons"} for {price}
                {free > 0 && `, and the first ${free === 1 ? "one is" : `${free} are`} free`}
              </span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  ) : (
    <p>The first course is on its way. I am still choosing the songs.</p>
  );
