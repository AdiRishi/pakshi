import { createFileRoute, Link } from "@tanstack/react-router";

import { CourseList } from "../components/CourseList";
import { Entrance } from "../components/Entrance";
import { openCourses } from "../pages";

export const Route = createFileRoute("/courses/")({
  loader: () => openCourses(),
  head: () => ({ meta: [{ title: "Courses | Asha’s Music Room" }] }),
  component: Courses,
});

function Courses() {
  return (
    <main>
      <Entrance title="Courses">
        <p>
          Watch me sing it, read the notation, then practise with the track until the neighbours
          know it too. Pay once and a course is yours, or{" "}
          <Link to="/membership">become a member</Link> and open them all.
        </p>
      </Entrance>
      <div className="page py-12">
        <CourseList courses={Route.useLoaderData()} />
      </div>
    </main>
  );
}
