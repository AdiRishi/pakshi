import { currentOption } from "pakshi/react";
import type { ReactNode } from "react";

import { containers, pictures } from "../rules";

type Container = (typeof containers)[number];
type Picture = (typeof pictures)[number];

interface SavedLooks {
  container: string;
  picture: string | null;
}

export interface Looks {
  container: Container;
  picture: Picture | null;
}

/** The outline of each container, what lies over its colour, and the middle of its label. */
const shapes: Record<Container, { outline: string; details: ReactNode; middle: [number, number] }> =
  {
    Tin: {
      outline: "M8 24h48v70H8z",
      details: (
        <>
          <path d="M14 30h5v58h-5z" className="fill-white/30" />
          <rect x="5" y="22" width="54" height="8" rx="3" className="fill-foil" />
          <rect x="5" y="88" width="54" height="8" rx="3" className="fill-foil" />
        </>
      ),
      middle: [32, 59],
    },
    Jar: {
      outline: "M14 14h36v10q8 3 8 11v53q0 8-8 8H14q-8 0-8-8V35q0-8 8-11z",
      details: (
        <>
          <path d="M11 38h5v48h-5z" className="fill-white/30" />
          <rect x="11" y="10" width="42" height="13" rx="3" className="fill-ink" />
        </>
      ),
      middle: [32, 61],
    },
    Packet: {
      outline: "M8 10l4.8 4 4.8-4 4.8 4 4.8-4 4.8 4 4.8-4 4.8 4 4.8-4 4.8 4 4.8-4v86H8z",
      details: (
        <>
          <path d="M8 22h48v4H8zM8 88h48v3H8z" className="fill-white/35" />
          <path d="M50 26h6v62h-6z" className="fill-ink/15" />
        </>
      ),
      middle: [31, 57],
    },
    Bottle: {
      outline: "M24 6h16v16q0 6 7 11 7 5 7 14v41q0 8-8 8H18q-8 0-8-8V47q0-9 7-14 7-5 7-11z",
      details: (
        <>
          <rect x="21" y="2" width="22" height="12" rx="3" className="fill-ink" />
          <path d="M15 46h4v42h-4z" className="fill-white/30" />
        </>
      ),
      middle: [32, 66],
    },
    Box: {
      outline: "M5 12h54v84H5z",
      details: (
        <>
          <path d="M5 12h54v10H5z" className="fill-ink/25" />
          <path d="M51 22h8v74h-8z" className="fill-ink/15" />
        </>
      ),
      middle: [28, 59],
    },
  };

const bowl = <path d="M3 17h26q0 12-9 12h-8q-9 0-9-12z" className="fill-tomato" />;

/** The colour of each packet, and the drawing on its label in a square of 32. */
const designs: Record<Picture, { colour: string; label?: string; drawing: ReactNode }> = {
  Tomatoes: {
    colour: "fill-tomato",
    drawing: (
      <>
        <circle cx="16" cy="18" r="12" className="fill-tomato" />
        <path d="M16 4l2 5 6-2-3 5 4 3-7-1-2 4-2-4-7 1 4-3-3-5 6 2z" className="fill-pea" />
      </>
    ),
  },
  Beans: {
    colour: "fill-cobalt",
    drawing: (
      <g className="fill-squash">
        <ellipse cx="10" cy="11" rx="8" ry="5" transform="rotate(-25 10 11)" />
        <ellipse cx="22" cy="17" rx="8" ry="5" transform="rotate(30 22 17)" />
        <ellipse cx="11" cy="23" rx="8" ry="5" transform="rotate(8 11 23)" />
      </g>
    ),
  },
  Fish: {
    colour: "fill-tomato",
    drawing: (
      <>
        <path d="M1 16Q11 4 22 14l8-7v18l-8-7Q11 28 1 16z" className="fill-cobalt" />
        <circle cx="8" cy="14.5" r="1.8" className="fill-white" />
      </>
    ),
  },
  Meat: {
    colour: "fill-pea",
    drawing: (
      <>
        <g className="fill-crust">
          <circle cx="16" cy="9" r="7" />
          <circle cx="9" cy="21" r="7" />
          <circle cx="23" cy="21" r="7" />
        </g>
        <path d="M4 26q12-7 24 0-12 6-24 0z" className="fill-tomato" />
      </>
    ),
  },
  Vegetables: {
    colour: "fill-pea",
    drawing: (
      <>
        <path d="M9 12h14l-7 19z" className="fill-squash" />
        <path d="M16 13Q6 8 9 1q6 3 7 8 1-5 7-8 3 7-7 12z" className="fill-pea" />
      </>
    ),
  },
  Peaches: {
    colour: "fill-squash",
    drawing: (
      <>
        <circle cx="16" cy="18" r="12" className="fill-squash" />
        <path d="M16 6q-7 11 0 24-3-12 0-24z" className="fill-tomato" />
        <path d="M16 7q3-7 11-5-2 7-11 5z" className="fill-pea" />
      </>
    ),
  },
  Pasta: {
    colour: "fill-cobalt",
    drawing: (
      <>
        <path
          d="M2 6l3 3-3 3 3 4-3 4 3 3-3 3 14-7 14 7-3-3 3-3-3-4 3-4-3-3 3-3-14 7z"
          className="fill-custard"
        />
        <rect x="13" y="11" width="6" height="10" rx="3" className="fill-squash" />
      </>
    ),
  },
  Rice: {
    colour: "fill-pea",
    label: "fill-custard",
    drawing: (
      <>
        <path d="M5 17q1-11 11-11t11 11z" className="fill-white" />
        {bowl}
      </>
    ),
  },
  Lentils: {
    colour: "fill-tomato",
    drawing: (
      <g className="fill-squash">
        <circle cx="16" cy="6" r="4.5" />
        <circle cx="7" cy="13" r="4.5" />
        <circle cx="25" cy="13" r="4.5" />
        <circle cx="16" cy="17" r="4.5" />
        <circle cx="8" cy="24" r="4.5" />
        <circle cx="24" cy="24" r="4.5" />
      </g>
    ),
  },
  Oats: {
    colour: "fill-cobalt",
    label: "fill-custard",
    drawing: (
      <g className="fill-crust">
        <path d="M15 9h2v22h-2z" />
        <path d="M16 0q4 5 0 10-4-5 0-10zM15 15Q7 14 6 7q8 1 9 8zM17 15q8-1 9-8-8 1-9 8zM15 24q-8-1-9-8 8 1 9 8zM17 24q8-1 9-8-8 1-9 8z" />
      </g>
    ),
  },
  Cereal: {
    colour: "fill-pea",
    drawing: (
      <>
        <path d="M4 17l4-8 5 4 3-8 5 7 5-3 2 8z" className="fill-squash" />
        {bowl}
      </>
    ),
  },
  Nuts: {
    colour: "fill-crust",
    drawing: (
      <>
        <path
          d="M10 2q9-1 9 8 0 4 4 6 8 5 3 12-6 5-12 0-3-3-5-8-7-3-6-10 1-7 7-8z"
          className="fill-squash"
        />
        <path
          d="M9 8l4 3M13 17l5-2M18 24l5-2"
          className="stroke-crust fill-none"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </>
    ),
  },
  Strawberries: {
    colour: "fill-tomato",
    drawing: (
      <>
        <path d="M16 31Q3 21 4 12q2-6 12-4 10-2 12 4 1 9-12 19z" className="fill-tomato" />
        <path d="M16 11L6 8l7-3 3-4 3 4 7 3z" className="fill-pea" />
        <path
          d="M11 15v2M21 15v2M16 18v2M13 23v1M19 23v1"
          className="stroke-custard"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </>
    ),
  },
  Sauce: {
    colour: "fill-tomato",
    drawing: (
      <>
        <path d="M12 3q14 2 11 16-13-1-11-16z" className="fill-pea" />
        <path d="M5 16h22v7q0 7-7 7h-8q-7 0-7-7z" className="fill-ink" />
        <path d="M1 16h30v3H1z" className="fill-plum" />
      </>
    ),
  },
  Milk: {
    colour: "fill-white",
    label: "fill-cobalt",
    drawing: (
      <>
        <path d="M7 3h18l-3 27H10z" className="fill-sky" />
        <path d="M8 10q4 3 8 0t8 0l-2 18H10z" className="fill-white" />
      </>
    ),
  },
  Oranges: {
    colour: "fill-squash",
    drawing: (
      <>
        <circle cx="16" cy="16" r="14" className="fill-squash" />
        <circle cx="16" cy="16" r="11" className="fill-custard" />
        <path
          d="M16 5v22M6.5 10.500l19 11M25.5 10.500l-19 11"
          className="stroke-squash"
          strokeWidth="2.5"
        />
      </>
    ),
  },
  Tea: {
    colour: "fill-pea",
    drawing: (
      <>
        <path d="M23 15h3q5 0 5 5t-5 5h-3" className="stroke-tomato fill-none" strokeWidth="3" />
        <path d="M3 13h21v10q0 7-7 7h-7q-7 0-7-7z" className="fill-tomato" />
        <path
          d="M9 9q-3-3 0-7M17 9q-3-3 0-7"
          className="stroke-plum fill-none"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </>
    ),
  },
  Cheese: {
    colour: "fill-tomato",
    drawing: (
      <>
        <path d="M2 15L24 5q6 3 6 10z" className="fill-custard" />
        <path d="M2 15h28v12H2z" className="fill-squash" />
        <g className="fill-custard">
          <circle cx="10" cy="21" r="3" />
          <circle cx="22" cy="23" r="2.5" />
        </g>
      </>
    ),
  },
  Nappies: {
    colour: "fill-pea",
    label: "fill-cobalt",
    drawing: (
      <>
        <path d="M2 7h28v9q-9 1-10 11h-8Q11 17 2 16z" className="fill-white" />
        <path d="M2 8h6v5H2zM24 8h6v5h-6z" className="fill-custard" />
        <path d="M16 15q-5-5-2-6 2 0 2 2 0-2 2-2 3 1-2 6z" className="fill-tomato" />
      </>
    ),
  },
  Toothbrush: {
    colour: "fill-cobalt",
    drawing: (
      <g transform="rotate(-40 16 16)">
        <rect x="-3" y="15" width="38" height="5" rx="2.5" className="fill-tomato" />
        <path d="M20 8h12v7H20z" className="fill-sky" />
      </g>
    ),
  },
};

const plain = {
  colour: "fill-plum",
  label: undefined,
  drawing: <path d="M5 9h22v4H5zM5 17h22v4H5z" className="fill-foil" />,
};

/** One packet as it stands on the shelf, or the gap that is waiting for it. */
export function Pack({
  container: savedContainer,
  picture: savedPicture,
  gap = false,
  className,
}: SavedLooks & { gap?: boolean; className?: string }) {
  const container = currentOption(containers, savedContainer);
  if (!container) return null;
  const picture = currentOption(pictures, savedPicture);
  const { outline, details, middle } = shapes[container];
  const { colour, label = "fill-white", drawing } = picture ? designs[picture] : plain;
  const [x, y] = middle;
  return (
    <svg aria-hidden viewBox="4 0 56 96" className={className}>
      {gap ? (
        <path
          d={outline}
          strokeWidth="2"
          strokeDasharray="6 5"
          className="stroke-ink fill-white/30"
        />
      ) : (
        <>
          <path d={outline} className={colour} />
          {details}
        </>
      )}
      <g className={gap ? "opacity-45" : undefined}>
        <circle cx={x} cy={y} r="20" className={label} />
        <g transform={`translate(${x - 13} ${y - 13}) scale(0.8125)`}>{drawing}</g>
      </g>
    </svg>
  );
}

/** Where a food stands in the warehouse, with its packet to compare. */
export const Shelf = ({ shelf, ...looks }: SavedLooks & { shelf: string }) => (
  <span className="border-ink grid w-12 shrink-0 justify-items-center border-b-4">
    <Pack {...looks} className="h-12" />
    <span className="tag order-first mb-1 w-full text-center text-2xl">{shelf}</span>
  </span>
);

export const No = ({ className }: { className: string }) => (
  <svg aria-hidden viewBox="0 0 24 24" className={className}>
    <path
      d="M4.6 4.6l14.8 14.8M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0z"
      stroke="currentColor"
      strokeWidth="3"
      fill="none"
    />
  </svg>
);

const places = 5;
const walls = ["bg-sky", "bg-blush", "bg-mint", "bg-custard", "bg-sky", "bg-mint", "bg-blush"];

interface Need extends SavedLooks {
  id: string;
  name: string;
  here: number;
  wanted: number;
}

/** The rack on the home page. Its tickets say how many we need where a shop shows a price. */
export function Shelves({ needs }: { needs: Need[] }) {
  return (
    <ul className="bg-ink flex flex-wrap">
      {needs.map(({ id, name, here, wanted, ...looks }, index) => {
        // One tin is still one tin, so a shelf only looks empty when it is.
        const there = here === 0 ? 0 : Math.max(1, Math.floor((here / wanted) * places));
        const first = index < 3;
        return (
          <li
            key={id}
            className={`border-ink flex grow flex-col border-x-4 ${first ? "basis-full lg:basis-1/3" : "basis-1/2 lg:basis-1/4"}`}
          >
            <div
              aria-hidden
              className={`flex flex-1 items-end justify-center px-3 ${first ? "gap-2 pt-10 sm:gap-4" : "gap-1 pt-8 sm:gap-3"} ${walls[index % walls.length]}`}
            >
              {Array.from({ length: places }, (_, place) => (
                <div
                  key={place}
                  className={`max-w-24 min-w-0 flex-1 ${place < there ? "motion-safe:animate-stock" : ""}`}
                  style={{ animationDelay: `${place * 70}ms` }}
                >
                  <Pack {...looks} gap={place >= there} className="block w-full" />
                </div>
              ))}
            </div>
            <div className="p-3 pt-4">
              <div
                className={`font-tag flex rounded-xs bg-white leading-none font-extrabold ${first ? "flex-row" : "h-full flex-col sm:flex-row"}`}
              >
                <p
                  className={`flex-1 px-3 py-2.5 sm:text-3xl ${first ? "text-2xl" : "min-h-21 text-[1.35rem] sm:min-h-0"}`}
                >
                  {name}
                  <span className="sr-only">, </span>
                  <span className="text-plum mt-1 block text-xl font-bold first-letter:uppercase">
                    {here === 0 ? "none left" : `${here} left`}
                  </span>
                </p>
                <p className="bg-tomato flex items-center gap-1.5 rounded-xs px-3 py-1.5 text-xl text-white sm:min-w-28 sm:flex-col sm:items-center sm:justify-center sm:gap-0">
                  <span className="text-4xl">{wanted - here}</span> more needed
                </p>
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
