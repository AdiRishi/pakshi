import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { seoHead } from "pakshi/react";
import { useActionState } from "react";
import { z } from "zod";

import { buy } from "../actions";
import { Problem } from "../components/forms";
import { LessonsDone } from "../components/LessonsDone";
import { PaymentOnItsWay } from "../components/PaymentOnItsWay";
import { openCourse } from "../pages";

export const Route = createFileRoute("/courses/$slug/")({
  validateSearch: z.object({ payment: z.string().optional() }),
  loaderDeps: ({ search }) => search,
  loader: ({ params, deps }) => openCourse({ data: { ...params, ...deps } }),
  head: ({ loaderData }) => seoHead(loaderData?.seo),
  component: Course,
});

function Course() {
  const course = Route.useLoaderData();
  const { slug, title, tamil, summary, price, open, waitsFor } = course;
  const { started, done, total, goOn, modules } = course;
  const pay = useServerFn(buy);
  const [problem, startPaying, paying] = useActionState(() => pay({ data: { slug } }), undefined);
  return (
    <main>
      <div className="bg-wall">
        <div className="page grid gap-x-12 gap-y-8 pt-10 pb-14 lg:grid-cols-[3fr_2fr]">
          <div>
            <h1>{title}</h1>
            <p className="font-song text-floor mt-2 text-4xl font-bold sm:text-5xl" lang="ta">
              {tamil}
            </p>
            <p className="mt-6 text-xl">{summary}</p>
          </div>
          <div className="grid gap-4 lg:self-end">
            {goOn && (open || started) && (
              <Link
                to="/courses/$slug/$lessonId"
                params={{ slug, lessonId: goOn.id }}
                className="button w-full"
              >
                {started ? `Go on with “${goOn.title}”` : "Start singing"}
              </Link>
            )}
            {started && <LessonsDone done={done} total={total} />}
            <PaymentOnItsWay title={waitsFor} />
            {!open && !waitsFor && (
              <form action={startPaying}>
                <button className="button w-full" disabled={paying}>
                  Buy this course for {price}
                </button>
                <Problem>{problem}</Problem>
                <p className="mt-3">
                  You pay once and it stays yours. <Link to="/membership">Members</Link> have it
                  already.
                </p>
              </form>
            )}
          </div>
        </div>
      </div>
      <ol className="page mt-12 grid gap-12">
        {modules.map((part) => (
          <li key={part.id} className="grid gap-x-12 gap-y-3 lg:grid-cols-[1fr_2fr]">
            <h2 className="text-3xl!">{part.title}</h2>
            <ol className="border-ink/20 divide-ink/20 divide-y border-y">
              {part.lessons.map((lesson) => (
                <li key={lesson.id}>
                  <Link
                    to="/courses/$slug/$lessonId"
                    params={{ slug, lessonId: lesson.id }}
                    className="hover:bg-wall flex justify-between gap-4 px-2 py-4"
                  >
                    <span className="font-medium">{lesson.title}</span>
                    <span className="text-leaf shrink-0">
                      {lesson.done ? "Done" : !open && (lesson.free ? "Free" : "In the course")}
                    </span>
                  </Link>
                </li>
              ))}
            </ol>
          </li>
        ))}
      </ol>
    </main>
  );
}
