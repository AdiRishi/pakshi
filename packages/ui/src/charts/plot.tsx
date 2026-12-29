import { areaY, defineChart, dot, lineY, rect } from "@tanstack/charts";
import { focusGuideX } from "@tanstack/charts/focus/guide";
import { decorative } from "@tanstack/charts/mark/decorative";
import { Chart } from "@tanstack/charts/react";
import { scaleLinear } from "@tanstack/charts/scales/linear";
import { tooltip } from "@tanstack/charts/tooltip";
import { useId } from "react";

import { useUi } from "../app/context.ts";
import type { ChartPoint, ChartProps } from "./points.ts";

const colours = {
  value: "var(--ui-primary)",
  before: "var(--ui-input)",
  grid: "var(--ui-border)",
  gap: "var(--ui-edge)",
};

const label = { fontSize: 12, opacity: 1 };

interface Place extends ChartPoint {
  readonly at: number;
}

type Read = (point: ChartPoint) => number | null | undefined;
const valueOf: Read = ({ value }) => value;
const beforeOf: Read = ({ before }) => before;

/** Zero is always on the scale, so that a line doesn't look steeper than it is. */
function heightsOf(values: readonly number[]) {
  const lowest = Math.min(0, ...values);
  const highest = Math.max(0, ...values);
  const scale = scaleLinear([lowest, lowest === highest ? 1 : highest], [0, 1]).nice(4);
  const ticks = scale.ticks(4);
  // There is no half visit, and no part of a cent.
  return { scale, ticks: values.every(Number.isInteger) ? ticks.filter(Number.isInteger) : ticks };
}

/** Runs of points without a value, from the first to the last of each. */
function gapsIn(places: readonly Place[]) {
  const gaps: { first: number; last: number }[] = [];
  for (const { at, value } of places) {
    if (value !== null) continue;
    const open = gaps.at(-1);
    if (open?.last === at - 1) open.last = at;
    else gaps.push({ first: at, last: at });
  }
  return gaps;
}

/** The lines, with what they stand for under the pointer. They go from left to right in every language. */
export function Plot({
  title,
  points,
  names,
  format,
  formatShort,
}: ChartProps & { formatShort: (value: number) => string }) {
  const { texts } = useUi();
  const gapId = useId();
  const places: readonly Place[] = points.map((point, at) => ({ ...point, at }));
  const hasBefore = names.before !== undefined;
  const { scale, ticks } = heightsOf(
    [valueOf, ...(hasBefore ? [beforeOf] : [])].flatMap((read) =>
      places.flatMap((place) => read(place) ?? []),
    ),
  );
  const [floor, ceiling] = scale.domain();
  const last = points.length - 1;
  const gaps = gapsIn(places);
  const write = (value: number | null | undefined) =>
    typeof value === "number" ? format(value) : texts.chart.noData;

  const line = (read: Read, look: { stroke: string; strokeDasharray?: string }) => {
    // Between two gaps there is nothing to draw a line to.
    const alone = places.filter(
      (place, at) =>
        typeof read(place) === "number" &&
        [places[at - 1], places[at + 1]].every((beside) => !beside || read(beside) == null),
    );
    return [
      decorative(lineY(places, { x: "at", y: read, strokeWidth: 2, ...look })),
      decorative(dot(alone, { x: "at", y: read, r: 3, fill: look.stroke })),
    ];
  };

  const definition = defineChart({
    marks: [
      decorative(
        rect(gaps, {
          x1: ({ first }) => Math.max(0, first - 0.5),
          x2: ({ last: end }) => Math.min(last, end + 0.5),
          y1: () => floor,
          y2: () => ceiling,
          fill: `url(#${gapId})`,
        }),
      ),
      decorative(
        areaY(places, { x: "at", y1: 0, y2: valueOf, fill: colours.value, fillOpacity: 0.07 }),
      ),
      ...(hasBefore ? line(beforeOf, { stroke: colours.before, strokeDasharray: "4 4" }) : []),
      ...line(valueOf, { stroke: colours.value }),
      // Every point can be reached, also one without a value.
      dot(places, { x: "at", y: ({ value }) => value ?? floor, r: 4, fillOpacity: 0 }),
      focusGuideX(places, {
        x: "at",
        y: ({ value }) => value ?? floor,
        xRule: { stroke: colours.before },
        marker: {
          radius: ({ value }) => (value === null ? 0 : 4),
          fill: colours.value,
          stroke: "var(--ui-background)",
          strokeWidth: 2,
        },
      }),
    ],
    scales: {
      x: {
        scale: scaleLinear(last > 0 ? [0, last] : [-1, 1], [0, 1]),
        axis: {
          line: false,
          ticks: {
            values: points.flatMap((_, at) =>
              at % Math.max(1, Math.ceil(last / 6)) === 0 ? at : [],
            ),
            size: 0,
            padding: 8,
            format: (at: number) => points[at]?.tick ?? points[at]?.label ?? "",
          },
          tickLabels: {
            anchor: ({ value }) =>
              last === 0 ? "middle" : value === 0 ? "start" : value === last ? "end" : "middle",
            ...label,
          },
        },
      },
      y: {
        scale,
        grid: { stroke: colours.grid, strokeOpacity: 1 },
        axis: {
          line: false,
          ticks: { values: ticks, size: 0, padding: 8, format: formatShort },
          tickLabels: label,
        },
      },
    },
    theme: { muted: "var(--ui-muted-foreground)" },
    focus: "nearest-x",
    focusRing: false,
    maxFocusDistance: Infinity,
    tooltip: {
      use: tooltip,
      motion: false,
      content: ([focused]) => {
        const place = focused && places[focused.datum.at];
        if (!place) return { rows: [] };
        return {
          title: place.label,
          rows: [
            { label: names.value, value: write(place.value), color: colours.value },
            ...(names.before !== undefined && place.before !== undefined
              ? [{ label: names.before, value: write(place.before), color: colours.before }]
              : []),
          ],
        };
      },
    },
  });

  return (
    <div dir="ltr" className="ui-chart min-w-0">
      <svg aria-hidden width={0} height={0} className="absolute">
        <pattern
          id={gapId}
          width={6}
          height={6}
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <path d="M0 0V6" stroke={colours.gap} strokeWidth={2} />
        </pattern>
      </svg>
      <Chart
        definition={definition}
        height={224}
        ariaLabel={title}
        ariaDescription={texts.chart.keys}
      />
    </div>
  );
}
