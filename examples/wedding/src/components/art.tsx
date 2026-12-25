const petal = (length: number, width: number) =>
  `M0 0C${-width} ${-length / 2} ${-width} ${-length} ${-width / 4} ${-length}` +
  `Q0 ${-length * 0.92} ${width / 4} ${-length}C${width} ${-length} ${width} ${-length / 2} 0 0`;

const rings = [
  { count: 18, length: 100, width: 17, fill: "fill-ember" },
  { count: 16, length: 82, width: 16, fill: "fill-marigold" },
  { count: 13, length: 60, width: 15, fill: "fill-ember" },
  { count: 10, length: 42, width: 13, fill: "fill-marigold" },
  { count: 7, length: 23, width: 9, fill: "fill-sun" },
];

/** A marigold with a radius of 100 around the middle of its own coordinates. */
function Blossom() {
  return rings.map(({ count, length, width, fill }, ring) => (
    <g key={length} className="petals" style={{ animationDelay: `${ring * 90}ms` }}>
      {Array.from({ length: count }, (_, turn) => (
        <path
          key={turn}
          className={fill}
          d={petal(length, width)}
          transform={`rotate(${((360 / count) * (turn + ring / 2)).toFixed(2)})`}
        />
      ))}
    </g>
  ));
}

export function Marigold({ className }: { className?: string }) {
  return (
    <svg viewBox="-100 -100 200 200" className={className} aria-hidden>
      <Blossom />
    </svg>
  );
}

const swag = 240;
const heads = Array.from({ length: 6 }, (_, side) =>
  Array.from({ length: 13 }, (__, step) => {
    const along = step / 13;
    return { x: (side + along) * swag, y: 10 + 4 * 58 * along * (1 - along), step };
  }),
).flat();

/** Marigolds and jasmine on a string, as they hang over a door in Kerala. */
export function Garland() {
  return (
    <svg
      viewBox="0 0 1440 114"
      preserveAspectRatio="xMidYMin slice"
      className="pointer-events-none absolute inset-x-0 top-0 h-24 min-h-[8vw] w-full sm:h-28"
      aria-hidden
    >
      {heads.map(({ x, y, step }) => (
        <g key={x} transform={`translate(${x.toFixed(1)} ${y.toFixed(1)})`}>
          {step === 0 && (
            <>
              <path className="fill-loch" d="M0 62C-13 74-9 92 0 104C9 92 13 74 0 62" />
              <circle className="fill-marigold" cy={22} r={11} />
              <circle className="fill-white" cy={39} r={6} />
              <circle className="fill-ember" cy={54} r={11} />
            </>
          )}
          <circle
            className={step % 4 === 2 ? "fill-white" : step % 2 ? "fill-marigold" : "fill-ember"}
            r={step % 4 === 2 ? 7 : 12}
          />
          {step % 4 !== 2 && <circle className="fill-sun" r={4} />}
        </g>
      ))}
    </svg>
  );
}

const ridges = {
  peak: "M0 120V74L150 44L262 66L430 12L520 40L604 28L790 88L960 50L1090 78L1230 30L1330 58L1440 40V120Z",
  hump: "M0 120V38L120 26L300 70L480 52L700 92L880 40L1010 14L1120 24L1240 8L1440 66V120Z",
  low: "M0 120V88L200 60L390 82L560 56L760 78L980 34L1180 70L1300 58L1440 84V120Z",
};

export type Outline = keyof typeof ridges;

/** The top edge of a section. It stands over the section before it, like the next hill. */
export function Ridge({ outline }: { outline: Outline }) {
  return (
    <svg
      viewBox="0 0 1440 120"
      preserveAspectRatio="none"
      className="pointer-events-none absolute inset-x-0 bottom-[calc(100%-1px)] h-16 w-full fill-current sm:h-28"
      aria-hidden
    >
      <path d={ridges[outline]} />
    </svg>
  );
}

function Cow() {
  return (
    <g>
      <path className="fill-ember" d="M-150 190C-150 90-110 40-30 34H70C160 40 180 110 176 190Z" />
      <path
        className="stroke-pollen fill-none"
        strokeWidth={15}
        strokeLinecap="round"
        d="M-52-34C-110-30-140-58-138-102M52-34C110-30 140-58 138-102"
      />
      <path
        className="fill-ember"
        d="M-50-12C-96-26-112 2-116 18C-84 26-62 20-48 6ZM50-12C96-26 112 2 116 18C84 26 62 20 48 6Z"
      />
      <path className="fill-marigold" d="M-58-30C-58-62 58-62 58-30L48 62C42 104-42 104-48 62Z" />
      <path className="fill-pollen" d="M-46 56C-46 34 46 34 46 56C46 104-46 104-46 56Z" />
      <circle className="fill-plum" cx={-17} cy={62} r={6} />
      <circle className="fill-plum" cx={17} cy={62} r={6} />
      <path
        className="stroke-plum fill-none"
        strokeWidth={4}
        strokeLinecap="round"
        d="M-16 80Q0 90 16 80"
      />
      <path
        className="fill-ember"
        d="M-64-34C-50-78 50-78 64-34L54 14L40-6L32 32L16-2L4 38L-10 0L-24 30L-34-6L-52 18Z"
      />
      {[-92, -74, -52, -27, 0, 27, 52, 74, 92].map((x, place) => (
        <g key={x} transform={`translate(${x} ${128 - (x * x) / 118})`}>
          <circle className={place % 2 ? "fill-white" : "fill-sun"} r={place % 2 ? 11 : 18} />
          {place % 2 === 0 && <circle className="fill-marigold" r={8} />}
        </g>
      ))}
    </g>
  );
}

/** A marigold comes up behind the hills. A cow has dressed for the day. */
export function Scene({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 1440 620"
      preserveAspectRatio="xMaxYMax slice"
      className={className}
      aria-hidden
    >
      <g transform="translate(1060 300) scale(2.6)">
        <Blossom />
      </g>
      <path
        className="fill-heather"
        d="M0 620V520L190 482L330 506L540 452L650 470L812 344L900 384L1010 356L1180 430L1290 380L1440 430V620Z"
      />
      <path className="fill-white" d="M812 344L874 372L846 374L830 398L808 374L778 384L766 380Z" />
      <path
        className="fill-dusk"
        d="M0 620V558L160 526L390 556L590 500L720 520L930 450L1110 510L1260 480L1440 530V620Z"
      />
      <g transform="translate(1222 420) scale(0.95)">
        <Cow />
      </g>
      <path
        className="fill-loch"
        d="M0 620V588L260 574L520 594L800 572L1060 590L1300 578L1440 592V620Z"
      />
    </svg>
  );
}
