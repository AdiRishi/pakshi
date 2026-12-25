import { createFileRoute, Link } from "@tanstack/react-router";

import { CourseList } from "../components/CourseList";
import { openCourses } from "../pages";

export const Route = createFileRoute("/courses/")({
  loader: () => openCourses(),
  head: () => ({ meta: [{ title: "Courses | Asha’s Music Room" }] }),
  component: Courses,
});

function Courses() {
  return (
    <main className="page py-12">
      <h1>Courses</h1>
      <p className="mt-5 mb-10 text-xl">
        Watch me sing it, read the notation, then practise with the track until the neighbours know
        it too. Pay once and a course is yours, or <Link to="/membership">become a member</Link> and
        open them all.
      </p>
      <CourseList courses={Route.useLoaderData()} />
    </main>
  );
}
