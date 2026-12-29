import { createFileRoute, Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { days, describeSelection, halls, programmeSearch, type ProgrammeSearch } from "../festival";
import { openProgramme } from "../pages";
import { Cancellation, Hall } from "../screening";
import { layOutDay } from "../timeline";
import { Sheet } from "../topo";

export const Route = createFileRoute("/")({
  validateSearch: programmeSearch,
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => openProgramme(deps),
  head: ({ match }) => ({
    meta: [
      { title: `${describeSelection(match.search)} | Scree Mountain Film Festival` },
      {
        name: "description",
        content: "Mountain films in three Lake District halls, 18 to 20 June 2027.",
      },
    ],
  }),
  component: Programme,
});

function Programme() {
  const screenings = Route.useLoaderData();
  const search = Route.useSearch();
  const daysShown = days.filter(
    (day) =>
      (!search.day || day.key === search.day) &&
      screenings.some((screening) => screening.day === day.label),
  );

  return (
    <main id="main">
      <header className="cover">
        <Sheet view="wide" />
        <Sheet view="narrow" />
        <div className="cover-words">
          <h1>
            <span className="unseen">Scree </span>Mountain Film Festival
          </h1>
          <p>
            18 to 20 June 2027
            <br />
            Lake District
          </p>
        </div>
      </header>

      <section id="programme" aria-labelledby="programme-title">
        <div className="key">
          <div className="key-summary">
            <h2 id="programme-title">Programme</h2>
            <p>
              <strong>
                {`${screenings.length} ${screenings.length === 1 ? "screening" : "screenings"}`}
              </strong>
              <br />
              {describeSelection(search)}
            </p>
          </div>
          <nav aria-label="Filter screenings">
            <Filter title="Day">
              <Choice search={{ ...search, day: undefined }}>All days</Choice>
              {days.map((day) => (
                <Choice key={day.key} search={{ ...search, day: day.key }}>
                  {`${day.label} ${day.shortDate}`}
                </Choice>
              ))}
            </Filter>
            <Filter title="Hall">
              <Choice search={{ ...search, hall: undefined }}>All halls</Choice>
              {halls.map((hall) => (
                <Choice key={hall.key} search={{ ...search, hall: hall.key }}>
                  <Hall name={hall.label} />
                </Choice>
              ))}
            </Filter>
            <Filter title="Captions">
              <Choice search={{ ...search, captions: undefined }}>All screenings</Choice>
              <Choice search={{ ...search, captions: "yes" }}>Open captions only</Choice>
            </Filter>
          </nav>
        </div>

        {daysShown.length === 0 && (
          <div className="empty">
            <h3>No screenings match these filters</h3>
            <a className="button" href="/#programme">
              See the full programme
            </a>
          </div>
        )}
        <div className="days">
          {daysShown.map((day) => (
            <Day
              key={day.key}
              day={day}
              screenings={screenings.filter((screening) => screening.day === day.label)}
              oneHall={search.hall !== undefined}
            />
          ))}
        </div>
      </section>

      <footer className="footer">
        <p>All times are UK local time. Open captions appear on screen for everyone.</p>
        <p className="screen-only">
          This page’s address keeps your day, hall and captions. Copy it to share them, or print the
          page to take it up the fell.
        </p>
      </footer>
    </main>
  );
}

function Filter({ title, children }: { title: string; children: ReactNode }) {
  const id = `filter-${title.toLowerCase()}`;
  return (
    <div className="filter">
      <h3 id={id}>{title}</h3>
      <ul aria-labelledby={id}>{children}</ul>
    </div>
  );
}

function Choice({ search, children }: { search: ProgrammeSearch; children: ReactNode }) {
  return (
    <li>
      <Link to="/" search={search} hash="programme" activeOptions={{ exact: true }}>
        {children}
      </Link>
    </li>
  );
}

interface DayProps {
  day: (typeof days)[number];
  screenings: Awaited<ReturnType<typeof openProgramme>>;
  oneHall: boolean;
}

function Day({ day, screenings, oneHall }: DayProps) {
  const { slots, hours } = layOutDay(screenings);
  return (
    <section className="day" aria-labelledby={day.key}>
      <header>
        <h3 id={day.key}>
          {day.label} <time dateTime={day.date}>{day.shortDate}</time>
        </h3>
      </header>
      <div className={oneHall ? "one-hall" : "all-halls"}>
        {!oneHall && (
          <div className="hall-names" aria-hidden="true">
            {halls.map((hall) => (
              <Hall key={hall.key} name={hall.label} />
            ))}
          </div>
        )}
        <div className="timeline">
          {hours.map((hour) => (
            <div key={hour.row} className="hour" style={{ gridRow: hour.row }} aria-hidden="true">
              <span>{hour.label}</span>
            </div>
          ))}
          <ol>
            {slots.map(({ showing, row, end, share }) => (
              <li
                key={showing.id}
                className="showing"
                data-status={showing.status}
                style={{
                  gridRow: `${row} / ${end}`,
                  gridColumn: halls.findIndex((hall) => hall.label === showing.hall) + 1,
                }}
              >
                <Pitch share={share} path={pitches[row % pitches.length]} />
                <time dateTime={`${day.date}T${showing.starts}`}>{showing.starts}</time>
                <div className="showing-details">
                  <h4>
                    <a href={showing.url}>{showing.film?.title ?? showing.title}</a>
                  </h4>
                  {showing.film && <p className="director">{showing.film.director}</p>}
                  <p className="where">
                    <Hall name={showing.hall} />
                  </p>
                  <p className="running">
                    {showing.film && <span>{showing.film.minutes} min</span>}
                    {showing.captioned && <span className="captions">open captions</span>}
                  </p>
                  <Cancellation screening={showing} />
                </div>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}

/** Solid while the film runs, dotted until the hall's next film. */
function Pitch({ share, path }: { share: number; path?: string }) {
  const film = share * 100;
  return (
    <svg className="pitch" aria-hidden="true">
      <svg viewBox="0 0 24 100" preserveAspectRatio="none">
        <path className="walk" d={path} />
      </svg>
      <svg viewBox={`0 0 24 ${film}`} height={`${film}%`} preserveAspectRatio="none">
        <path className="casing" d={path} />
        <path className="rope" d={path} />
      </svg>
    </svg>
  );
}

const pitches = [
  "M12 0C12 14 5 26 8 44S18 72 12 100",
  "M12 0C13 18 20 30 16 50S6 78 12 100",
  "M12 0C10 22 17 34 15 56S9 84 12 100",
];
