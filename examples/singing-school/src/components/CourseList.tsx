import { Link } from "@tanstack/react-router";

import type { openCourses } from "../pages";

type Courses = Awaited<ReturnType<typeof openCourses>>;

export const CourseList = ({ courses }: { courses: Courses }) =>
  courses.length ? (
    <ul className="shelf grid gap-2">
      {courses.map(({ id, slug, title, tamil, summary, price, lessons, free }) => (
        <li key={id}>
          <Link
            to="/courses/$slug"
            params={{ slug }}
            className="silk group grid items-center gap-x-12 gap-y-4 py-9 pr-6 sm:pr-12 lg:grid-cols-[2fr_3fr] lg:py-12"
          >
            <span
              className="font-song text-3xl leading-tight font-bold wrap-anywhere sm:text-5xl lg:text-4xl xl:text-5xl"
              lang="ta"
            >
              {tamil}
            </span>
            <span className="grid gap-2">
              <span className="font-song text-3xl leading-tight font-bold group-hover:underline group-hover:decoration-2 group-hover:underline-offset-6">
                {title}
              </span>
              <span className="max-w-prose">{summary}</span>
              <span className="font-semibold">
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
