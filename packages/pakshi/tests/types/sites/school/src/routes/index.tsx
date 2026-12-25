import { createFileRoute, Link } from "@tanstack/react-router";

import { listCourses } from "../courses";

export const Route = createFileRoute("/")({ loader: () => listCourses(), component: Home });

function Home() {
  return (
    <main>
      {Route.useLoaderData().map((course) => (
        <Link key={course.id} to="/courses/$slug" params={{ slug: course.slug }}>
          <h2>{course.title}</h2>
          <p>{course.summary}</p>
          <p>{course.price}</p>
        </Link>
      ))}
    </main>
  );
}
