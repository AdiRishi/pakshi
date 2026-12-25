import { useState, type ReactNode } from "react";

import { sing, swaras } from "./sing";

/** A window in Chennai has iron bars. These seven are the notes of the first raga. */
export function MusicRoom({ children, actions }: { children: ReactNode; actions: ReactNode }) {
  const [sounding, setSounding] = useState<{ name: string; count: number }>();
  return (
    <section className="room overflow-hidden">
      <div className="page grid gap-x-12 lg:grid-cols-[1fr_1.05fr]">
        <div className="flex flex-col justify-between gap-8 pt-8 pb-10 lg:pt-14 lg:pb-0">
          <div>{children}</div>
          <div className="flex flex-wrap items-center gap-3 lg:h-(--floor-height)">{actions}</div>
        </div>
        <div className="lg:pt-10">
          <div className="border-teak bg-teak relative mx-auto h-64 max-w-xl overflow-hidden rounded-t-sm border-[14px] sm:h-80 lg:h-96">
            <Outside />
            <div className="absolute inset-0 grid grid-cols-7">
              {swaras.map(({ name, tamil, ratio }) => (
                <button
                  key={name}
                  type="button"
                  className="bar group flex cursor-pointer justify-center focus-visible:-outline-offset-4"
                  aria-label={`Sing ${name}, ${tamil}`}
                  data-sounding={sounding?.name === name || undefined}
                  onClick={() => {
                    sing(ratio);
                    setSounding(({ count } = { name, count: 0 }) => ({ name, count: count + 1 }));
                  }}
                >
                  <span
                    key={sounding?.name === name ? sounding.count : 0}
                    className="bg-ink group-hover:bg-brass h-full w-2.5 rounded-full sm:w-3"
                  />
                </button>
              ))}
            </div>
          </div>
          <div className="bg-teak mx-auto h-4 max-w-[calc(36rem+2rem)] rounded-sm" />
          <div className="h-12 lg:h-28" />
          <div
            className="mx-auto grid h-[calc(var(--floor-height)+0.5rem)] max-w-xl grid-cols-7 gap-2 pt-2 sm:gap-3"
            aria-hidden
            lang="ta"
          >
            {swaras.map(({ name, tamil }, index) => (
              <div
                key={name}
                className="light text-floor-shade font-song flex justify-center pt-4 text-3xl font-bold sm:text-5xl"
                style={{ animationDelay: `${index * 90}ms` }}
                data-sounding={sounding?.name === name || undefined}
              >
                {tamil}
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

/** What Asha sees from her mat: an early sky, a coconut palm, the roof of the neighbours and a crow. */
const Outside = () => (
  <svg
    viewBox="0 0 560 360"
    preserveAspectRatio="xMidYMax slice"
    className="absolute inset-0 size-full"
    aria-hidden
  >
    <defs>
      <linearGradient id="sky" x1="0" x2="0" y1="0" y2="1">
        <stop offset="0" stopColor="#8cc3cf" />
        <stop offset="0.6" stopColor="#fbe7ae" />
        <stop offset="1" stopColor="#ffc56b" />
      </linearGradient>
    </defs>
    <path fill="url(#sky)" d="M0 0h560v360H0z" />
    <circle cx="396" cy="232" r="44" fill="#fff6d2" />
    <path fill="#c9705a" d="M0 300h190l22-22h150l20 22h178v60H0z" />
    <path fill="#a9543f" d="M212 278h150l20 22H190z" />
    <path fill="#e8c9a0" d="M236 306h34v54h-34zM300 306h34v26h-34z" />
    <path
      fill="none"
      stroke="#5a3520"
      strokeWidth="11"
      strokeLinecap="round"
      d="M92 362c10-90 8-150 30-214"
    />
    <g fill="#2f6b52">
      <path d="M122 148c-34-30-84-22-112 22 38-16 74-20 112-22z" />
      <path d="M122 148c-46-8-78 24-84 82 24-40 50-62 84-82z" />
      <path d="M122 148c-24-42-20-86 14-116 0 42 2 78-14 116z" />
      <path d="M122 148c14-44 54-68 104-56-40 14-74 30-104 56z" />
      <path d="M122 148c42-20 88-6 112 40-40-22-74-34-112-40z" />
      <path d="M122 148c32 12 52 46 46 92-14-38-26-62-46-92z" />
    </g>
    <g fill="#8a5a2b">
      <circle cx="114" cy="158" r="8" />
      <circle cx="130" cy="160" r="8" />
    </g>
    <path stroke="#17322e" strokeWidth="2" d="M382 268c60 10 120 10 178 0" fill="none" />
    <g fill="#17322e">
      <path d="M446 262c-4-16 8-28 24-28 4-12 20-14 26-4l12 4-12 4c0 16-12 26-28 26l-30 12z" />
      <path stroke="#17322e" strokeWidth="2.5" d="M466 262v12M476 262v12" />
    </g>
  </svg>
);
