import crag from "./crag.svg";
import { halls } from "./festival";

const letters = [
  "M4 6 58 0 62 24 30 27 29 38 56 41 63 52 60 94 52 100 2 97 0 73 33 74 34 62 8 60 0 50Z",
  "M74 4 128 0 130 27 97 29 96 72 129 70 131 96 76 100 68 92 69 10Z",
  "M136 2 188 0 198 10 196 48 186 57 163 64 163 99 136 100ZM162 22V43L172 42V22ZM168 66 187 60 201 98 173 101Z",
  "M205 0 263 3 261 27 232 26V38L255 37 256 60 232 61 233 74 240 73 234 99 207 100ZM242.5 73 266 71 268 98 237 100Z",
  "M275 3 333 0 330 24 302 27 300 44 273 50ZM303 41 326 38 328 60 305 63ZM272 54 301 48 303 66 300 76 313 78 307 101 274 98ZM316 79 339 84 333 107 310 102ZM342 97 348 100 344 107 339 104ZM326 111 333 110 335 116 328 118Z",
].join("");

export function Wordmark() {
  return (
    <svg className="wordmark" viewBox="0 0 348 118" role="img" aria-label="Scree">
      <path d={letters} />
    </svg>
  );
}

/** Points on the crag, from its foot to the skyline. Each line starts above its hall's programme column. */
const lines = {
  "old-mill": [
    [432, 600],
    [446, 548],
    [424, 492],
    [452, 446],
    [444, 398],
    [498, 350],
    [490, 300],
    [540, 262],
    [550, 236],
    [582, 218],
  ],
  "fell-hall": [
    [832, 600],
    [848, 540],
    [818, 478],
    [838, 420],
    [896, 366],
    [880, 300],
    [926, 236],
    [904, 168],
    [934, 106],
    [914, 26],
  ],
  boathouse: [
    [1232, 600],
    [1214, 546],
    [1238, 496],
    [1196, 440],
    [1208, 380],
    [1158, 330],
    [1170, 272],
    [1140, 222],
    [1152, 180],
  ],
} as const;

interface SheetProps {
  /** Where the crag sits on the sheet, and the part of the sheet to show. */
  view: "wide" | "narrow" | "strip";
  hall?: string;
}

const views = {
  wide: {
    panels: 4,
    width: 1600,
    height: 900,
    crag: [0, 300, 1, 1],
    label: 21,
    letters: "translate(44 58) scale(4.36 2.62)",
  },
  narrow: {
    panels: 2,
    width: 400,
    height: 610,
    crag: [-126, 252, 0.35, 0.6],
    label: 11,
    letters: "translate(14 26) scale(1.07 1.5)",
  },
  strip: { panels: 4, width: 1600, height: 640, crag: [200, 40, 1, 1], label: 21, letters: null },
} as const;

/** The art is one drawing. Each panel shows a slice of it, leaning the other way from the last. */
export function Sheet({ view, hall }: SheetProps) {
  const { panels, width, height, crag: place, label: radius, letters: lettering } = views[view];
  const [left, top, across, up] = place;
  const panel = width / panels;
  const lean = 0.045;
  return (
    <svg className={`sheet ${view}`} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <defs>
        <linearGradient id={`${view}-shade`}>
          <stop offset="0" stopOpacity=".3" />
          <stop offset=".16" stopOpacity=".13" />
          <stop offset="1" stopOpacity=".1" />
        </linearGradient>
        <g id={`${view}-art`} className={view}>
          <path className="sky" d={`M0-900H${width}V${height + 40}H0Z`} />
          <g transform={`translate(${left} ${top}) scale(${across} ${up})`}>
            <image href={crag} width="1600" height="600" />
            <path d="M-200 494H2V598H1600V700H-200Z" />
          </g>
          {halls.map(({ key, label }, index) => {
            if (hall && label !== hall) return null;
            const points = lines[key].map(([x, y]) => [left + x * across, top + y * up] as const);
            const path = `M${points.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join(" ")}`;
            const [foot = 0] = points[0] ?? [];
            return (
              <g key={key} className="line">
                <path className="casing" strokeWidth={radius * 0.9} d={path} />
                <path className="rope" strokeWidth={radius / 3} pathLength="1" d={path} />
                {[3, 5, 7].map((belay) => {
                  const [x, y] = points[belay] ?? [];
                  return (
                    <circle
                      key={belay}
                      className="stance"
                      cx={x}
                      cy={y}
                      r={radius * 0.42}
                      strokeWidth={radius / 4}
                    />
                  );
                })}
                <g transform={`translate(${foot} ${height - radius * 3})`} fontSize={radius * 1.42}>
                  <circle className="mark" r={radius} strokeWidth={radius * 0.3} />
                  <text className="number" y={radius * 0.43}>
                    {index + 1}
                  </text>
                  <text
                    className="name"
                    x={radius * 1.6}
                    y={radius * 0.43}
                    strokeWidth={radius * 0.45}
                  >
                    {label}
                  </text>
                </g>
              </g>
            );
          })}
          {lettering && <path d={letters} transform={lettering} />}
        </g>
      </defs>
      {Array.from({ length: panels }, (_, index) => {
        const edge = index * panel;
        const slope = index % 2 ? -lean : lean;
        const pivot = index % 2 ? edge + panel : edge;
        return (
          <g key={index} transform={`matrix(1 ${slope} 0 1 0 ${-slope * pivot})`}>
            <clipPath id={`${view}-${index}`}>
              <path d={`M${edge}-900h${panel + 1}V${height + 40}h${-panel - 1}Z`} />
            </clipPath>
            <g clipPath={`url(#${view}-${index})`}>
              <use href={`#${view}-art`} />
              {index % 2 === 1 && (
                <path
                  fill={`url(#${view}-shade)`}
                  d={`M${edge}-900h${panel + 1}V${height + 40}h${-panel - 1}Z`}
                />
              )}
            </g>
          </g>
        );
      })}
    </svg>
  );
}
