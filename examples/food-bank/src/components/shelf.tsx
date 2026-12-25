import type { ReactNode } from "react";

import type { containers } from "../rules";

type Container = (typeof containers)[number];

const drawings: Record<Container, ReactNode> = {
  Tin: (
    <>
      <rect x="5" y="16" width="30" height="40" rx="3" className="fill-tin" />
      <rect x="5" y="24" width="30" height="24" className="fill-berry" />
      <rect x="11" y="31" width="18" height="10" rx="5" className="fill-white" />
      <rect x="4" y="14" width="32" height="4" rx="2" className="fill-river" />
      <rect x="4" y="53" width="32" height="3" rx="1.5" className="fill-river" />
    </>
  ),
  Jar: (
    <>
      <path d="M8 20h24l3 6v26a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4V26z" className="fill-tin" />
      <path d="M5 34h30v18a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4z" className="fill-berry" />
      <rect x="10" y="36" width="20" height="13" rx="2" className="fill-white" />
      <rect x="8" y="12" width="24" height="8" rx="2" className="fill-ink" />
    </>
  ),
  Packet: (
    <>
      <path d="M6 8l4 3 4-3 4 3 4-3 4 3 4-3 4 3v45H6z" className="fill-river" />
      <rect x="6" y="24" width="28" height="18" className="fill-daffodil" />
      <path d="M12 36l5-6 4 4 3-3 4 5z" className="fill-ink" />
    </>
  ),
  Bottle: (
    <>
      <path d="M15 12h10v8l6 9v23a4 4 0 0 1-4 4H13a4 4 0 0 1-4-4V29l6-9z" className="fill-tin" />
      <rect x="9" y="33" width="22" height="14" className="fill-leaf" />
      <rect x="14" y="5" width="12" height="8" rx="2" className="fill-leaf" />
    </>
  ),
  Box: (
    <>
      <rect x="3" y="12" width="34" height="44" rx="1" className="fill-leaf" />
      <rect x="3" y="12" width="34" height="9" className="fill-ink" />
      <circle cx="20" cy="37" r="10" className="fill-white" />
      <circle cx="20" cy="37" r="5" className="fill-daffodil" />
    </>
  ),
};

const places = 5;

/** One place on the rack. Dashed outlines stand for what is missing. */
export function Bay({
  name,
  container,
  full,
}: {
  name: string;
  container: Container;
  full: number;
}) {
  // One tin is still one tin, so a shelf only looks empty when it is.
  const there = full === 0 ? 0 : Math.max(1, Math.floor(full * places));
  return (
    <li className="flex flex-col">
      <div aria-hidden className="bg-mist flex flex-1 items-end justify-center gap-0.5 px-3 pt-8">
        {Array.from({ length: places }, (_, place) => (
          <svg key={place} viewBox="0 0 40 56" className="w-full max-w-14 min-w-0">
            {place < there ? (
              <g
                className="motion-safe:animate-stock"
                style={{ animationDelay: `${place * 60}ms` }}
              >
                {drawings[container]}
              </g>
            ) : (
              <rect
                x="5"
                y="14"
                width="30"
                height="41"
                rx="3"
                strokeWidth="1.5"
                strokeDasharray="4 3"
                className="stroke-river fill-none"
              />
            )}
          </svg>
        ))}
      </div>
      <div className="bg-ink h-2" />
      <div className="bg-river min-h-16 px-3 pb-3">
        <p className="tag inline-block rounded-b-sm px-3 pt-1.5 pb-2 text-2xl">
          {name}
          <span className="sr-only">{there ? ", running low" : ", none left"}</span>
        </p>
      </div>
    </li>
  );
}
