import { createFileRoute, Link } from "@tanstack/react-router";
import { ActionForm } from "pakshi/react";
import { z } from "zod";

import { buy } from "../actions";
import { Problem } from "../components/forms";
import { LessonsDone } from "../components/LessonsDone";
import { PaymentOnItsWay } from "../components/PaymentOnItsWay";
import { openCourse } from "../pages";

export const Route = createFileRoute("/courses/$slug/")({
  validateSearch: z.object({ payment: z.string().optional() }),
  loaderDeps: ({ search }) => search,
  loader: ({ params, deps }) => openCourse({ ...params, ...deps }),
  component: Course,
});

function Course() {
  const course = Route.useLoaderData();
  const { slug, title, tamil, summary, price, open, waitsFor } = course;
  const { started, done, total, goOn, modules } = course;
  return (
    <main>
      <div className="bg-silk text-jasmine hem">
        <div className="page grid gap-x-16 gap-y-10 pt-8 pb-16 sm:pt-12 lg:grid-cols-[3fr_2fr] lg:pb-20">
          <div>
            <p
              className="font-song text-mango text-5xl leading-tight font-bold wrap-anywhere sm:text-7xl"
              lang="ta"
            >
              {tamil}
            </p>
            <h1 className="mt-3 text-4xl! sm:text-5xl!">{title}</h1>
            <p className="mt-6 text-xl">{summary}</p>
          </div>
          <div className="panel text-ink grid gap-4 self-end">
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
              <ActionForm action={buy} values={{ slug }}>
                {(form) => (
                  <>
                    <button className="button w-full" disabled={form.pending}>
                      Buy this course for {price}
                    </button>
                    <Problem>{form.refused?.message}</Problem>
                    <p className="mt-3">
                      You pay once and it stays yours. <Link to="/membership">Members</Link> have it
                      already.
                    </p>
                  </>
                )}
              </ActionForm>
            )}
          </div>
        </div>
      </div>
      <ol className="page mt-12 grid gap-12">
        {modules.map((part) => (
          <li key={part.id} className="grid gap-x-12 gap-y-3 lg:grid-cols-[1fr_2fr]">
            <h2 className="text-3xl! sm:text-4xl!">{part.title}</h2>
            <ol className="border-lac divide-slate/30 divide-y border-t-2">
              {part.lessons.map((lesson) => (
                <li key={lesson.id}>
                  <Link
                    to="/courses/$slug/$lessonId"
                    params={{ slug, lessonId: lesson.id }}
                    className="hover:bg-mist flex justify-between gap-4 px-3 py-4 text-xl"
                  >
                    <span className="font-medium">{lesson.title}</span>
                    <span className="text-slate shrink-0 text-lg">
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
