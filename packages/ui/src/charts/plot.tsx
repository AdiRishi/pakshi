import { useState } from "react";

import { useWidth } from "../app/use-width.ts";
import type { ChartPoint, ChartProps } from "./points.ts";
import { ticksAround } from "./scale.ts";

const height = 200;
const top = 8;

/** The lines, with what they stand for under the pointer. They go from left to right in every language. */
export function Plot({
  title,
  points,
  names,
  format,
  formatShort,
}: ChartProps & { formatShort: (value: number) => string }) {
  const { ref, width } = useWidth();
  const [at, setAt] = useState<number | null>(null);
  const ticks = ticksAround(points.flatMap(({ value, before = 0 }) => [value, before]));
  const lowest = ticks[0] ?? 0;
  const highest = ticks.at(-1) ?? 1;
  const last = points.length - 1;
  const x = (index: number) => 4 + (last > 0 ? (index / last) * (width - 8) : (width - 8) / 2);
  const y = (value: number) => top + ((highest - value) / (highest - lowest)) * (height - top - 1);
  const path = (read: (point: ChartPoint) => number | undefined) =>
    points
      .flatMap((point, index) => {
        const value = read(point);
        return value === undefined ? [] : [`${x(index)},${y(value)}`];
      })
      .join(" ");
  const point = at === null ? undefined : points[at];
  const middle = Math.floor(last / 2);

  return (
    <div dir="ltr" className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2">
      <div
        aria-hidden
        className="text-muted-foreground relative text-end text-xs tabular-nums"
        style={{ height }}
      >
        {ticks.map((tick) => (
          <span
            key={tick}
            className="absolute end-0 -translate-y-1/2 whitespace-nowrap"
            style={{ top: y(tick) }}
          >
            {formatShort(tick)}
          </span>
        ))}
        {/* As wide as the widest of them, which stand outside of the flow. */}
        <span className="invisible">{formatShort(highest)}</span>
      </div>
      <div ref={ref} className="relative">
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={title}
          className="block touch-pan-y"
          onPointerMove={({ clientX, currentTarget }) => {
            // Browsers disagree about `offsetX` over a line in the drawing.
            const { left } = currentTarget.getBoundingClientRect();
            const part = (clientX - left) / width;
            if (last >= 0 && width > 0) {
              setAt(Math.max(0, Math.min(last, Math.round(part * last))));
            }
          }}
          onPointerLeave={() => setAt(null)}
        >
          {ticks.map((tick) => (
            <line
              key={tick}
              x1={0}
              x2={width}
              y1={y(tick)}
              y2={y(tick)}
              className="stroke-border"
            />
          ))}
          {at !== null && (
            <line x1={x(at)} x2={x(at)} y1={top} y2={height} className="stroke-control" />
          )}
          {names.before !== undefined && (
            <polyline
              points={path(({ before }) => before)}
              fill="none"
              strokeWidth={2}
              strokeLinejoin="round"
              className="stroke-control"
            />
          )}
          <polyline
            points={path(({ value }) => value)}
            fill="none"
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
            className="stroke-foreground"
          />
          {at !== null && point && (
            <circle
              cx={x(at)}
              cy={y(point.value)}
              r={4}
              strokeWidth={2}
              className="fill-foreground stroke-background"
            />
          )}
        </svg>
        {at !== null && point && (
          <div
            aria-hidden
            className="bg-background border-border shadow-ui pointer-events-none absolute top-0 z-10 border px-2.5 py-1.5 whitespace-nowrap"
            style={at > last / 2 ? { right: width - x(at) + 10 } : { left: x(at) + 10 }}
          >
            <p className="text-muted-foreground">{point.label}</p>
            <p className="font-semibold">{format(point.value)}</p>
            {point.before !== undefined && (
              <p className="text-muted-foreground">{`${names.before}: ${format(point.before)}`}</p>
            )}
          </div>
        )}
        <div aria-hidden className="text-muted-foreground mt-1.5 flex justify-between text-xs">
          {[...new Set([0, middle, last])].map((index) => (
            <span key={index}>{points[index]?.label}</span>
          ))}
        </div>
      </div>
    </div>
  );
}
