import { createFileRoute } from "@tanstack/react-router";
import { ActionForm } from "pakshi/react";

import { Booking, Problem } from "../components/booking";
import { StationSection } from "../components/station-section";
import { count, nightsBetween, shortDay } from "../dates";
import { cancelStay, openStation } from "../pages";
import { bunksInStation, lastFortnight } from "../station";

export const Route = createFileRoute("/")({
  validateSearch: ({ fortnight }): { fortnight?: number } =>
    typeof fortnight === "number" &&
    Number.isInteger(fortnight) &&
    fortnight > 0 &&
    fortnight <= lastFortnight
      ? { fortnight }
      : {},
  loaderDeps: ({ search }) => ({ fortnight: search.fortnight ?? 0 }),
  loader: ({ deps }) => openStation(deps),
  component: Station,
});

function Station() {
  const { notes, volunteer, stays, ...chart } = Route.useLoaderData();
  const { fortnight = 0 } = Route.useSearch();
  const returnTo = fortnight ? `/?fortnight=${fortnight}` : "/";

  return (
    <div className="sheet">
      <header className="relative">
        <nav
          aria-label="Your account"
          className="relative z-10 flex flex-wrap justify-end gap-x-6 px-5 pt-4 sm:px-10 sm:pt-7"
        >
          {volunteer ? (
            <>
              <span className="mr-auto py-2 sm:mr-0">{volunteer}</span>
              <a className="py-2" href="#stays">
                Your stays
              </a>
              <a className="py-2" href="/pakshi/sign-out">
                Sign out
              </a>
            </>
          ) : (
            <a className="py-2" href={`/pakshi/sign-in?${new URLSearchParams({ returnTo })}`}>
              Volunteer sign in
            </a>
          )}
        </nav>
        <div className="relative z-10 px-5 pt-6 sm:px-10 xl:absolute xl:top-12 xl:max-w-[41%] xl:pt-0">
          <h1 className="lettering title">Cairn Field Station</h1>
          <p className="mt-4 max-w-[42ch] text-pretty">
            Six bunks at 412 metres in Strathcairn, for volunteers who count birds, plant pine and
            read the rain gauge.
          </p>
        </div>
        <StationSection />
      </header>

      <main className="px-5 pb-16 sm:px-10">
        {notes.notice && (
          <p className="border-pencil mb-9 max-w-[70ch] border-l-4 pl-4">
            <strong>Station notice.</strong> {notes.notice}
          </p>
        )}

        <section aria-labelledby="chart">
          <Booking {...chart} volunteer={volunteer} fortnight={fortnight} />
        </section>

        {volunteer && <Stays stays={stays} />}

        <section
          aria-label="Before you set off"
          className="mt-20 grid gap-x-12 gap-y-10 md:grid-cols-3"
        >
          <Note title="Getting here">{notes.wayIn}</Note>
          <Note title="What to bring">{notes.bring}</Note>
          <Note title="The working day">{notes.mornings}</Note>
        </section>
      </main>

      <footer className="title-block">
        <dl>
          <div>
            <dt>Station</dt>
            <dd>Strathcairn, Highlands</dd>
          </div>
          <div>
            <dt>Height</dt>
            <dd>412 m, 24 m above the loch</dd>
          </div>
          <div>
            <dt>Sleeps</dt>
            <dd>{bunksInStation}, in one bunkroom</dd>
          </div>
          <div>
            <dt>Warden</dt>
            <dd>
              <a href="tel:+441632960142">01632 960142</a>
            </dd>
          </div>
        </dl>
      </footer>
    </div>
  );
}

function Note({ title, children }: { title: string; children: string }) {
  return (
    <div>
      <h2 className="lettering text-2xl">{title}</h2>
      <p className="mt-3 max-w-[48ch] text-pretty whitespace-pre-line">{children}</p>
    </div>
  );
}

function Stays({ stays }: Pick<Awaited<ReturnType<typeof openStation>>, "stays">) {
  return (
    <section id="stays" aria-labelledby="stays-title" className="mt-20 scroll-mt-8">
      <h2 id="stays-title" className="lettering text-3xl sm:text-4xl">
        Your stays
      </h2>
      <p className="text-line mt-2">Other volunteers can’t see these. The warden can.</p>
      {stays.length === 0 && <p className="mt-6">Nothing booked. Choose your nights above.</p>}
      <ul className="mt-6 max-w-4xl">
        {stays.map(({ id, arrival, departure, bunks }) => {
          const dates = `${shortDay(arrival)} to ${shortDay(departure)}`;
          return (
            <li
              key={id}
              className="border-faint grid items-center gap-x-8 gap-y-3 border-t py-5 last:border-b sm:grid-cols-[1fr_auto]"
            >
              <div>
                <h3 className="lettering text-pencil text-2xl">{dates}</h3>
                <p>
                  {count(bunks, "bunk")} for {count(nightsBetween(arrival, departure), "night")}
                </p>
              </div>
              <ActionForm action={cancelStay} values={{ id }}>
                {(form) => (
                  <>
                    <details className="cancel">
                      <summary aria-label={`Cancel the stay from ${dates}`}>
                        Cancel this stay
                      </summary>
                      <button className="button-quiet" disabled={form.pending}>
                        {form.pending ? "Cancelling…" : `Give up ${count(bunks, "bunk")}`}
                      </button>
                    </details>
                    {form.refused && <Problem>{form.refused.message}</Problem>}
                  </>
                )}
              </ActionForm>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
