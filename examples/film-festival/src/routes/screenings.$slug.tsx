import { createFileRoute } from "@tanstack/react-router";
import { previewField } from "pakshi/react";

import { days } from "../festival";
import { Masthead } from "../masthead";
import { readScreening } from "../pages";
import { Cancellation, Hall } from "../screening";
import { Sheet } from "../topo";

export const Route = createFileRoute("/screenings/$slug")({
  loader: ({ params }) => readScreening(params),
  component: ScreeningPage,
});

const dayOf = (label: string) => days.find((day) => day.label === label);

function ScreeningPage() {
  const screening = Route.useLoaderData();
  const { film, others } = screening;
  const day = dayOf(screening.day);

  return (
    <>
      <Masthead />
      <main id="main" className="screening">
        <div className="screening-cover">
          <Sheet view="strip" hall={screening.hall} />
          <div className="screening-title">
            <h1>{film?.title ?? screening.title}</h1>
            {film && <p>Directed by {film.director}</p>}
          </div>
        </div>
        <Cancellation screening={screening} />
        <dl className="facts">
          <div>
            <dt>When</dt>
            <dd>
              <time dateTime={day && `${day.date}T${screening.starts}`}>
                <span {...previewField(screening, "day")}>
                  {screening.day} {day?.shortDate}
                </span>
                {", "}
                <span {...previewField(screening, "starts")}>{screening.starts}</span>
              </time>
            </dd>
          </div>
          <div>
            <dt>Hall</dt>
            <dd {...previewField(screening, "hall")}>
              <Hall name={screening.hall} />
            </dd>
          </div>
          {film && (
            <div>
              <dt>Running time</dt>
              <dd>{film.minutes} min</dd>
            </div>
          )}
          <div>
            <dt>Captions</dt>
            <dd {...previewField(screening, "captioned")}>
              {screening.captioned ? "Open captions" : "No open captions"}
            </dd>
          </div>
        </dl>
        <div className="about">
          {film && <p className="synopsis">{film.synopsis}</p>}
          {others.length > 0 && (
            <section aria-labelledby="others">
              <h2 id="others">Also showing</h2>
              <ul>
                {others.map((other) => (
                  <li key={other.id}>
                    <a href={other.url}>
                      {`${other.day} ${dayOf(other.day)?.shortDate}, ${other.starts}, ${other.hall}`}
                    </a>
                    {other.captioned && <span className="captions">Open captions</span>}
                    {other.status === "Cancelled" && <strong>Cancelled</strong>}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <a className="button" href={day ? `/?day=${day.key}#programme` : "/#programme"}>
            {`${screening.day}’s programme`}
          </a>
        </div>
      </main>
    </>
  );
}
