import clsx from "clsx";
import { useState, type ReactNode } from "react";

import { Button } from "../actions/button.tsx";
import { useUi } from "../app/context.ts";
import { Numbers } from "./numbers.tsx";
import { Plot } from "./plot.tsx";
import type { ChartProps } from "./points.ts";

interface LineChartProps extends ChartProps {
  /** Writes a value beside the lines, where there is little room, such as "₹2K". */
  formatShort?: (value: number) => string;
}

/** How a number changes over time, also against the time before. */
export function LineChart({ title, points, names, format, formatShort = format }: LineChartProps) {
  const { texts } = useUi();
  const [isTable, setIsTable] = useState(false);
  const hasGap = points.some(({ value }) => value === null);

  return (
    <figure className="ui-panel m-0 grid gap-3">
      <figcaption className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <h3 className="text-sm">{title}</h3>
        {(names.before !== undefined || hasGap) && (
          <span className="text-muted-foreground flex flex-wrap gap-x-4">
            <Key mark="border-primary border-t-2">{names.value}</Key>
            {names.before !== undefined && (
              <Key mark="border-control border-t-2 border-dashed">{names.before}</Key>
            )}
            {hasGap && <Key mark="ui-chart-gap h-3">{texts.chart.noData}</Key>}
          </span>
        )}
        <span className="ms-auto print:hidden">
          <Button
            variant="quiet"
            label={isTable ? texts.chart.showChart : texts.chart.showTable}
            onAction={() => setIsTable(!isTable)}
          />
        </span>
      </figcaption>
      {isTable ? (
        <Numbers title={title} points={points} names={names} format={format} />
      ) : (
        <Plot
          title={title}
          points={points}
          names={names}
          format={format}
          formatShort={formatShort}
        />
      )}
    </figure>
  );
}

const Key = ({ mark, children }: { mark: string; children: ReactNode }) => (
  <span className="flex items-center gap-1.5">
    <span aria-hidden className={clsx("w-4", mark)} />
    {children}
  </span>
);
