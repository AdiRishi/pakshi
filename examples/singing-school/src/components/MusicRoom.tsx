import { useState, type ReactNode } from "react";

import { sing, swaras } from "./sing";

/** A window in Chennai has iron bars. These seven are the notes of the first raga. */
export function MusicRoom({ title, children }: { title: string; children: ReactNode }) {
  const [sounding, setSounding] = useState<{ name: string; count: number }>();
  return (
    <section className="room bg-silk text-jasmine overflow-hidden">
      <div className="mx-auto grid max-w-[96rem] lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:grid-rows-[auto_1fr] lg:pl-10">
        <h1 className="px-5 pt-6 pb-8 sm:px-10 lg:px-0 lg:pt-14 lg:text-[clamp(3.75rem,5vw,5.5rem)] lg:leading-[0.98]">
          {title}
        </h1>
        <div className="relative lg:row-span-2 lg:self-end lg:pt-10">
          <div className="relative z-1 mx-5 sm:mx-10 sm:w-[46%] lg:mx-0 lg:ml-6 lg:w-[52%]">
            <div className="border-leaf relative h-60 overflow-hidden border-[14px] sm:h-[22rem] lg:h-[clamp(22rem,29vw,28rem)]">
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
                      className="bg-ink group-hover:bg-mango group-data-sounding:bg-mango h-full w-2.5 rounded-full sm:w-3"
                    />
                  </button>
                ))}
              </div>
            </div>
            <div className="-mx-3 h-4 bg-[#0d4f3b]" />
          </div>
          <div className="bg-lac relative mt-8 h-82 sm:h-(--floor) lg:mt-14 lg:bg-transparent">
            <div
              className="mx-5 grid h-28 grid-cols-7 gap-1.5 sm:mx-10 sm:h-full sm:w-[46%] sm:gap-2.5 lg:mx-0 lg:ml-6 lg:w-[52%]"
              aria-hidden
              lang="ta"
            >
              {swaras.map(({ name, tamil }, index) => (
                <div
                  key={name}
                  className="light text-lac-deep font-song flex justify-center pt-3 text-3xl font-bold sm:text-4xl"
                  style={{ animationDelay: `${index * 90}ms` }}
                  data-sounding={sounding?.name === name || undefined}
                >
                  {tamil}
                </div>
              ))}
            </div>
            <img
              src="/lesson.svg"
              alt="Asha sings with a tambura in her arm. A girl with ribbons in her plaits sits in front of her and counts the beat on her hand."
              width="540"
              height="530"
              className="pointer-events-none absolute right-3 bottom-3 z-2 w-[min(17rem,76%)] sm:right-4 sm:bottom-6 sm:w-[49%] lg:right-0"
            />
          </div>
        </div>
        <div className="bg-lac flex flex-col justify-between gap-8 px-5 pb-12 sm:px-10 sm:pt-8 lg:bg-transparent lg:p-0">
          {children}
        </div>
      </div>
    </section>
  );
}

/** What Asha sees from her mat: an early sky, the temple tower, a coconut palm, the terraces and a crow. */
const Outside = () => (
  <svg
    viewBox="0 0 560 420"
    preserveAspectRatio="xMidYMax slice"
    className="absolute inset-0 size-full"
    aria-hidden
  >
    <path fill="#ff8f7a" d="M0 0h560v420H0z" />
    <path fill="#ffa877" d="M0 96c120-26 240 14 360-6 80-12 140-8 200 4v326H0z" />
    <path fill="#ffc46b" d="M0 184c90 16 200-20 320-4 100 14 170-8 240-2v242H0z" />
    <path fill="#ffdf85" d="M0 262c140-20 260 12 380-4 70-8 120 0 180 6v156H0z" />
    <circle cx="246" cy="236" r="46" fill="#fff6d2" />
    <g fill="#b01e63">
      <path d="M356 340l22-190h104l22 190z" />
      <path d="M382 128h96v26h-96zM372 192h116v9H372zM368 232h124v9H368zM363 274h134v9H363z" />
      <path d="M380 130c4-22 14-30 24-30 6-8 46-8 52 0 10 0 20 8 24 30z" />
      <path d="M396 100l4-16 4 16zM414 95l4-18 4 18zM433 95l4-18 4 18zM452 100l4-16 4 16z" />
    </g>
    <g fill="#ffc46b">
      <path d="M420 206c0-14 20-14 20 0v20h-20zM418 248c0-16 24-16 24 0v20h-24zM416 292c0-18 28-18 28 0v36h-28zM422 170c0-12 16-12 16 0v16h-16z" />
      <path d="M392 212h10v12h-10zM458 212h10v12h-10zM388 254h12v13h-12zM460 254h12v13h-12zM384 298h13v16h-13zM463 298h13v16h-13z" />
    </g>
    <path fill="#d42e7a" d="M200 420v-88h96v-22h84v22h180v88z" />
    <path fill="#8a1450" d="M0 420v-72h146v-24h92v44h180v-20h142v72z" />
    <path
      fill="#ffc46b"
      d="M170 340h18v26h-18zM202 340h18v26h-18zM470 366h26v22h-26zM60 368h26v22H60z"
    />
    <path stroke="#8a1450" strokeWidth="4" d="M330 366v-46M312 326h36M316 338h28" fill="none" />
    <path fill="none" stroke="#5b2a14" strokeWidth="13" d="M84 420C98 320 92 250 120 178" />
    <g fill="#12694f">
      <path d="M120 180C84 148 30 156 0 206c40-18 80-24 120-26z" />
      <path d="M120 180c-50-6-84 30-88 94 24-46 52-70 88-94z" />
      <path d="M120 180c14-50 58-78 114-64-44 16-82 34-114 64z" />
      <path d="M120 180c46-22 98-6 122 46-42-26-80-40-122-46z" />
    </g>
    <g fill="#0d4f3b">
      <path d="M120 180C92 134 96 84 134 50c2 46 4 88-14 130z" />
      <path d="M120 180c36 12 60 50 54 104-18-44-32-72-54-104z" />
      <path d="M120 180c-24 20-34 56-26 104 14-36 26-68 26-104z" />
    </g>
    <path
      fill="#8a4a1c"
      d="M104 184a9 9 0 1 1 18 6 9 9 0 1 1 16 0 9 9 0 1 1-20 6 9 9 0 0 1-14-12z"
    />
    <path stroke="#0b2545" strokeWidth="2.500" d="M206 300c120 22 240 18 354-14" fill="none" />
    <path
      fill="#0b2545"
      d="M286 288c-2-20 12-32 30-32 6-14 24-14 30-3l14 5-14 4c-2 18-14 30-34 30l-40 16z"
    />
    <path stroke="#0b2545" strokeWidth="3" d="M306 288v24M316 288v24" />
  </svg>
);
