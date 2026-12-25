import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";

import { finishLesson, openLesson } from "../courses";

export const Route = createFileRoute("/courses/$slug/$lessonId")({
  loader: ({ params }) => openLesson({ data: params }),
  component: LessonPage,
});

function LessonPage() {
  const params = Route.useParams();
  const { lesson } = Route.useLoaderData();
  const finish = useServerFn(finishLesson);
  return (
    <main>
      <h1>{lesson.title}</h1>
      <iframe src={lesson.video} title={lesson.title} allowFullScreen />
      {lesson.pdf && <a href={lesson.pdf.url}>{lesson.pdf.name}</a>}
      <form action={() => finish({ data: params })}>
        <button>I finished this lesson</button>
      </form>
    </main>
  );
}
