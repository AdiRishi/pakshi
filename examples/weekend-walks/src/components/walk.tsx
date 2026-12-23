import type { Client } from "pakshi";
import type { ReactNode } from "react";

import type config from "../../pakshi.config";
import { formatDate, formatDistance, formatTime } from "../dates";
import type { Locale } from "../locale";
import { messages } from "../messages";
import type { Photo } from "../photo";

type Content = Client<typeof config>["content"];
export type Draft = NonNullable<Awaited<ReturnType<Content["preview"]>>>;
type Walk = Extract<Draft, { collection: "walks" }>["data"];
export type Leader = NonNullable<Awaited<ReturnType<Content["leaders"]["get"]>>>;

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-slate-700">{label}</dt>
      <dd className="mt-1 text-xl font-bold tracking-tight">{children}</dd>
    </div>
  );
}

function Summary({ children }: { children: string }) {
  return (
    <p className="mt-6 max-w-[38rem] text-xl leading-relaxed whitespace-pre-line">{children}</p>
  );
}

// The header and the route share these columns, so the leader lines up under the photo.
const photoColumns = "lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,4fr)] lg:gap-x-16";

/** Hangs below the header, over the start of the route. */
function WalkPhoto({ photo, lang }: { photo: Photo; lang: Locale | undefined }) {
  return (
    <div
      lang={lang}
      className="@container -mb-12 max-w-xl lg:mt-8 lg:-mb-24 lg:max-w-none lg:self-end"
    >
      <img
        {...photo}
        alt={photo.alt}
        sizes="(min-width: 80rem) 28.5rem, (min-width: 64rem) 38vw, min(36rem, 90vw)"
        className="h-auto max-h-[125cqi] min-h-[56.25cqi] w-full rounded-2xl object-cover"
      />
    </div>
  );
}

function Missing({ children }: { children: ReactNode }) {
  return <span className="font-medium text-slate-700 italic">{children}</span>;
}

interface WalkViewProps {
  walk: Walk;
  leader: Leader | null;
  photo: Photo | undefined;
  /** The language of the page around the walk. */
  locale: Locale;
  /** The language the walk is written in. */
  contentLocale: Locale;
  setOff: boolean;
}

export function WalkView({ walk, leader, photo, locale, contentLocale, setOff }: WalkViewProps) {
  const t = messages[locale];
  const { title, summary, startsAt, meetingPoint, distanceKm, body } = walk;
  const lang = contentLocale === locale ? undefined : contentLocale;
  const start = startsAt && formatTime(startsAt, locale);
  return (
    <article>
      <header className="bg-foam flow-root">
        <div className="page pt-10 sm:pt-16">
          {lang && <p className="mb-4 font-medium">{t.onlyIn[lang]}</p>}
          <h1 lang={lang} className="display">
            {title || <Missing>{t.noTitle}</Missing>}
          </h1>
          <div className={photo && photoColumns}>
            <div className={photo ? "pb-12 lg:pb-20" : "pb-14 sm:pb-20"}>
              {summary && (
                <div lang={lang}>
                  <Summary>{summary}</Summary>
                </div>
              )}
              <dl className="mt-12 flex flex-wrap gap-x-14 gap-y-7">
                <Fact label={t.when}>
                  {startsAt ? (
                    <time dateTime={startsAt.toISOString()}>
                      <span className="block first-letter:uppercase">
                        {formatDate(startsAt, locale)}
                      </span>
                      {start}
                    </time>
                  ) : (
                    <Missing>{t.noDate}</Missing>
                  )}
                </Fact>
                <Fact label={t.meetAt}>
                  {meetingPoint ? (
                    <span lang={lang}>{meetingPoint}</span>
                  ) : (
                    <Missing>{t.noMeetingPoint}</Missing>
                  )}
                </Fact>
                {distanceKm !== undefined && (
                  <Fact label={t.distance}>{formatDistance(distanceKm, locale)}</Fact>
                )}
                {leader && <Fact label={t.leader}>{leader.data.name}</Fact>}
              </dl>
              {setOff && <p className="mt-10 font-bold">{t.setOff}</p>}
            </div>
            {photo && <WalkPhoto photo={photo} lang={lang} />}
          </div>
        </div>
      </header>
      <div
        className={`page grid gap-y-16 ${
          photo
            ? `pt-28 pb-14 sm:pb-20 lg:pt-20 ${photoColumns}`
            : "py-14 empty:hidden sm:py-20 lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-24"
        }`}
      >
        {body && body.length > 0 && (
          <section>
            <h2>{t.route}</h2>
            <ol lang={lang} className="route mt-10">
              {start && meetingPoint && (
                <li data-stop>
                  <h3>{meetingPoint}</h3>
                  <p>{start}</p>
                </li>
              )}
              {body.map((block, index) =>
                block.type === "stop" ? (
                  <li key={index} data-stop>
                    <h3>{block.data.title}</h3>
                    {block.data.note && <p>{block.data.note}</p>}
                  </li>
                ) : (
                  <li key={index}>
                    <p>{block.data.text}</p>
                  </li>
                ),
              )}
            </ol>
          </section>
        )}
        {leader?.data.bio && (
          <section className={photo && "lg:nth-2:pt-20"}>
            <h2 className="text-2xl!">{leader.data.name}</h2>
            <p
              lang={leader.locale === locale ? undefined : leader.locale}
              className="mt-4 leading-relaxed whitespace-pre-line text-slate-700"
            >
              {leader.data.bio}
            </p>
          </section>
        )}
      </div>
    </article>
  );
}

export function LeaderView({
  leader: { name, bio },
  locale,
}: {
  leader: Extract<Draft, { collection: "leaders" }>["data"];
  locale: Locale;
}) {
  const t = messages[locale];
  return (
    <article className="bg-foam">
      <div className="page pt-10 pb-14 sm:pt-16 sm:pb-20">
        <p className="mb-4 font-medium">{t.leader}</p>
        <h1 className="display">{name || <Missing>{t.noName}</Missing>}</h1>
        {bio && <Summary>{bio}</Summary>}
      </div>
    </article>
  );
}
