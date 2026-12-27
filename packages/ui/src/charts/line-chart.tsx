import { useState } from "react";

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

  return (
    <figure className="ui-panel m-0 grid gap-3">
      <figcaption className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <h3 className="text-sm">{title}</h3>
        {names.before !== undefined && (
          <span className="text-muted-foreground flex flex-wrap gap-x-4">
            <span className="flex items-center gap-1.5">
              <span aria-hidden className="bg-foreground h-0.5 w-4" />
              {names.value}
            </span>
            <span className="flex items-center gap-1.5">
              <span aria-hidden className="bg-control h-0.5 w-4" />
              {names.before}
            </span>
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
