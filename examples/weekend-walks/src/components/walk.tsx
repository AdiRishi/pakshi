import type { Client } from "pakshi";
import type { ReactNode } from "react";

import type config from "../../pakshi.config";
import { formatDate, formatDistance, formatTime } from "../dates";
import type { Locale } from "../locale";
import { messages } from "../messages";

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

function Heading({ children, summary }: { children: ReactNode; summary?: string }) {
  return (
    <>
      <h1 className="display">{children}</h1>
      {summary && (
        <p className="mt-6 max-w-[38rem] text-xl leading-relaxed whitespace-pre-line">{summary}</p>
      )}
    </>
  );
}

function Missing({ children }: { children: ReactNode }) {
  return <span className="font-medium text-slate-700 italic">{children}</span>;
}

interface WalkViewProps {
  walk: Walk;
  leader: Leader | null;
  /** The language of the page around the walk. */
  locale: Locale;
  /** The language the walk is written in. */
  contentLocale: Locale;
  setOff: boolean;
}

export function WalkView({ walk, leader, locale, contentLocale, setOff }: WalkViewProps) {
  const t = messages[locale];
  const { title, summary, startsAt, meetingPoint, distanceKm, body } = walk;
  const lang = contentLocale === locale ? undefined : contentLocale;
  const start = startsAt && formatTime(startsAt, locale);
  return (
    <article>
      <header className="bg-foam">
        <div className="page pt-10 pb-14 sm:pt-16 sm:pb-20">
          {lang && <p className="mb-4 font-medium">{t.onlyIn[lang]}</p>}
          <div lang={lang}>
            <Heading summary={summary}>{title || <Missing>{t.noTitle}</Missing>}</Heading>
          </div>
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
      </header>
      <div className="page grid gap-16 py-14 empty:hidden sm:py-20 lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-24">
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
          <section>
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
        <Heading summary={bio}>{name || <Missing>{t.noName}</Missing>}</Heading>
      </div>
    </article>
  );
}
