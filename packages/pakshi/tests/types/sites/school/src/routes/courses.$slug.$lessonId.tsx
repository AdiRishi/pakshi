import { createFileRoute } from "@tanstack/react-router";
import { useAction } from "pakshi/react";

import { finishLesson, openLesson } from "../courses";

export const Route = createFileRoute("/courses/$slug/$lessonId")({
  loader: ({ params }) => openLesson(params),
  component: LessonPage,
});

function LessonPage() {
  const params = Route.useParams();
  const { lesson } = Route.useLoaderData();
  const { run, pending } = useAction(finishLesson);
  return (
    <main>
      <h1>{lesson.title}</h1>
      <iframe src={lesson.video} title={lesson.title} allowFullScreen />
      {lesson.pdf && <a href={lesson.pdf.url}>{lesson.pdf.name}</a>}
      <button disabled={pending} onClick={() => run(params)}>
        I finished this lesson
      </button>
    </main>
  );
}
