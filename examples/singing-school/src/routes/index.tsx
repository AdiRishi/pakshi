import { createFileRoute, getRouteApi, Link } from "@tanstack/react-router";
import { seoHead } from "pakshi/react";

import { CourseList } from "../components/CourseList";
import { MusicRoom } from "../components/MusicRoom";
import { Day, Time, WhoseTime } from "../components/time";
import { openHome } from "../pages";

export const Route = createFileRoute("/")({
  loader: () => openHome(),
  head: ({ loaderData }) => seoHead(loaderData?.seo),
  component: Home,
});

const door = getRouteApi("__root__");

function Home() {
  const { headline, welcome, about, courses, classes } = Route.useLoaderData();
  const { concert } = door.useLoaderData();
  return (
    <main>
      <MusicRoom
        actions={
          <>
            <Link to="/courses" className="button lg:bg-sun lg:text-ink lg:hover:bg-jasmine">
              Try a free lesson
            </Link>
            <Link
              to="/classes"
              className="button-quiet lg:border-jasmine lg:text-jasmine lg:hover:bg-floor-shade"
            >
              Sing with others
            </Link>
          </>
        }
      >
        <h1>{headline}</h1>
        <p className="mt-6 text-xl whitespace-pre-line">{welcome}</p>
        <p className="mt-4">
          The window sings, by the way. Touch the bars from left to right. That is the first scale
          we learn, and it belongs to the early morning.
        </p>
      </MusicRoom>

      <section className="page grid gap-8 py-16 lg:grid-cols-[1fr_2fr]">
        <h2>Sing with others this week</h2>
        {classes.length ? (
          <div>
            <ul className="divide-ink/20 divide-y">
              {classes.map(({ classId, title, starts, left }) => (
                <li
                  key={`${classId}${starts.toISOString()}`}
                  className="flex flex-wrap items-baseline justify-between gap-x-6 py-4"
                >
                  <span className="font-song text-2xl font-semibold">{title}</span>
                  <span>
                    <Day at={starts} />, <Time at={starts} />
                    <span className="text-leaf">
                      {" "}
                      {left ? `${left} ${left === 1 ? "place" : "places"} left` : "full"}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
            {classes[0] && (
              <p className="mt-4">
                Times are in <WhoseTime at={classes[0].starts} />.{" "}
                <Link to="/classes">See every class and book</Link>
              </p>
            )}
          </div>
        ) : (
          <p>No classes for the moment. I am resting my voice.</p>
        )}
      </section>

      <section className="bg-jasmine py-16">
        <div className="page">
          <h2 className="mb-6">Courses to watch when you like</h2>
          <CourseList courses={courses} />
        </div>
      </section>

      {concert && (
        <section className="bg-sun">
          <div className="page grid items-end gap-6 py-12 lg:grid-cols-[2fr_1fr]">
            <div>
              <h2>{concert.title}</h2>
              <p className="font-song text-floor text-3xl font-semibold" lang="ta">
                {concert.tamil}
              </p>
              <p className="mt-3">
                {concert.when}, {concert.hall}
              </p>
            </div>
            <Link
              to="/concerts/$slug"
              params={{ slug: concert.slug }}
              className="button lg:justify-self-end"
            >
              Get a seat
            </Link>
          </div>
        </section>
      )}

      <section className="page grid gap-8 pt-16 lg:grid-cols-[1fr_2fr]">
        <h2>Who is laughing in there?</h2>
        <p className="text-xl whitespace-pre-line">{about}</p>
      </section>
    </main>
  );
}
