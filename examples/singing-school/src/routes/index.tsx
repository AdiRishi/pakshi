import { createFileRoute, getRouteApi, Link } from "@tanstack/react-router";

import { CourseList } from "../components/CourseList";
import { Mats } from "../components/Mats";
import { MusicRoom } from "../components/MusicRoom";
import { Day, Time, WhoseTime } from "../components/time";
import { openHome } from "../pages";

export const Route = createFileRoute("/")({
  loader: () => openHome(),
  component: Home,
});

const door = getRouteApi("__root__");

function Home() {
  const { headline, welcome, about, courses, classes } = Route.useLoaderData();
  const { concert } = door.useLoaderData();
  return (
    <main>
      <MusicRoom title={headline}>
        <div className="grid gap-7">
          <p className="text-xl whitespace-pre-line">{welcome}</p>
          <div className="flex flex-wrap gap-4">
            <Link to="/courses" className="button button-mango">
              Try a free lesson
            </Link>
            <Link to="/classes" className="button-quiet">
              Sing with others
            </Link>
          </div>
        </div>
        <p className="lg:h-(--floor) lg:max-w-md lg:pt-6">
          The window sings, by the way. Touch the bars from left to right. That is the first scale
          we learn, and it belongs to the early morning.
        </p>
      </MusicRoom>

      <section className="page py-16 lg:py-24">
        <h2>Sing with others this week</h2>
        {classes.length ? (
          <>
            <ul className="tala mt-10 grid lg:grid-cols-3">
              {classes.map(({ classId, title, starts, places, left }) => (
                <li
                  key={`${classId}${starts.toISOString()}`}
                  className="grid content-start gap-2 py-6 lg:px-8 lg:py-2 lg:first:pl-0"
                >
                  <span className="font-medium">
                    <Day at={starts} />
                  </span>
                  <span className="font-song text-lac text-6xl leading-none font-bold tracking-tight whitespace-nowrap">
                    <Time at={starts} />
                  </span>
                  <h3 className="mb-2">{title}</h3>
                  <Mats places={places} left={left} />
                </li>
              ))}
            </ul>
            {classes[0] && (
              <p className="mt-8">
                Times are in <WhoseTime at={classes[0].starts} />.{" "}
                <Link to="/classes">See every class and book</Link>
              </p>
            )}
          </>
        ) : (
          <p className="mt-6">No classes for the moment. I am resting my voice.</p>
        )}
      </section>

      <section className="bg-jasmine py-16 lg:py-24">
        <div className="page">
          <h2 className="mb-10">Courses to watch when you like</h2>
          <CourseList courses={courses} />
        </div>
      </section>

      {concert && (
        <section className="bg-night text-jasmine hem overflow-hidden">
          <div className="page grid items-center gap-x-16 gap-y-4 py-16 lg:grid-cols-[3fr_2fr] lg:py-10">
            <div className="grid justify-items-start gap-4">
              <p
                className="font-song text-mango text-5xl leading-tight font-bold sm:text-7xl"
                lang="ta"
              >
                {concert.tamil}
              </p>
              <h2>{concert.title}</h2>
              <p className="text-xl">
                {concert.when}, {concert.hall}
              </p>
              <Link
                to="/concerts/$slug"
                params={{ slug: concert.slug }}
                className="button button-mango mt-4"
              >
                Get a seat
              </Link>
            </div>
            <img src="/kolam.svg" alt="" className="w-full max-w-md max-lg:mx-auto lg:my-8" />
          </div>
        </section>
      )}

      <section className="page grid items-end gap-x-16 gap-y-10 pt-16 lg:grid-cols-[2fr_3fr] lg:pt-24">
        <img src="/coffee.svg" alt="" className="relative w-56 max-lg:order-1 lg:-mb-14 lg:w-80" />
        <div className="self-center">
          <h2>Who is laughing in there?</h2>
          <p className="mt-6 text-2xl leading-relaxed whitespace-pre-line">{about}</p>
        </div>
      </section>
    </main>
  );
}
