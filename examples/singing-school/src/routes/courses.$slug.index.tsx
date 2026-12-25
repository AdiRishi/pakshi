import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { seoHead } from "pakshi/react";
import { useActionState } from "react";

import { buy } from "../actions";
import { Problem } from "../components/forms";
import { openCourse } from "../pages";

export const Route = createFileRoute("/courses/$slug/")({
  loader: ({ params }) => openCourse({ data: params }),
  head: ({ loaderData }) => seoHead(loaderData?.seo),
  component: Course,
});

function Course() {
  const { slug, title, tamil, summary, price, open, started, done, total, goOn, modules } =
    Route.useLoaderData();
  const pay = useServerFn(buy);
  const [problem, start, paying] = useActionState(() => pay({ data: { slug } }), undefined);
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
          <div className="lg:self-end">
            {goOn && (open || started) && (
              <Link
                to="/courses/$slug/$lessonId"
                params={{ slug, lessonId: goOn.id }}
                className="button w-full"
              >
                {started ? `Go on with “${goOn.title}”` : "Start singing"}
              </Link>
            )}
            {started && (
              <p className="mt-4">
                <progress className="accent-floor h-3 w-full" value={done} max={total} />
                {done} of {total} lessons done
              </p>
            )}
            {!open && (
              <form action={start} className="mt-4">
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
