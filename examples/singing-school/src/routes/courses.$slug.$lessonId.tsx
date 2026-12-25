import { createFileRoute, Link } from "@tanstack/react-router";

import { Lesson } from "../components/Lesson";
import { openLesson } from "../pages";

export const Route = createFileRoute("/courses/$slug/$lessonId")({
  loader: ({ params }) => openLesson({ data: params }),
  head: ({ loaderData }) => ({
    meta: [{ title: `${loaderData?.title ?? "Lesson"} | Asha’s Music Room` }],
  }),
  component: LessonPage,
});

function LessonPage() {
  const lesson = Route.useLoaderData();
  const { slug, lessonId } = Route.useParams();
  return (
    <main className="page py-10">
      <p>
        <Link to="/courses/$slug" params={{ slug }}>
          Back to {lesson.course}
        </Link>
      </p>
      <h1 className="mt-3 mb-8 text-4xl! sm:text-5xl!">{lesson.title}</h1>
      {lesson.open ? (
        <Lesson key={lessonId} slug={slug} lessonId={lessonId} lesson={lesson} />
      ) : (
        <div className="bg-wall max-w-prose rounded-lg p-6">
          <p>
            This lesson is part of the course. You can buy the course for {lesson.price}, or become
            a member and open them all.
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <Link to="/courses/$slug" params={{ slug }} className="button">
              See the course
            </Link>
            <Link to="/membership" className="button-quiet">
              See membership
            </Link>
          </div>
          <p className="mt-5">
            You have it already? <Link to="/you">Come in first</Link>, so that I know it is you.
          </p>
        </div>
      )}
    </main>
  );
}
