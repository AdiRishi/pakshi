import { useUi } from "../app/context.ts";
import type { ChartProps } from "./points.ts";

/** What a chart shows, in numbers, for whoever can't see it or wants to know exactly. */
export function Numbers({ title, points, names, format }: ChartProps) {
  const { texts } = useUi();
  const cell = (value: number | null | undefined) => {
    if (value === undefined) return <td>{""}</td>;
    if (value === null) return <td className="text-muted-foreground">{texts.chart.noData}</td>;
    return <td>{format(value)}</td>;
  };
  return (
    <div className="max-h-64 overflow-y-auto">
      <table className="[&_tr]:border-border w-full text-start tabular-nums [&_:is(td,th)]:py-1 [&_:is(td,th)]:text-end [&_:is(td,th):first-child]:text-start [&_tr]:border-b">
        <thead>
          <tr className="text-muted-foreground">
            <th scope="col" className="font-normal">
              {title}
            </th>
            <th scope="col" className="font-normal">
              {names.value}
            </th>
            {names.before !== undefined && (
              <th scope="col" className="font-normal">
                {names.before}
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {points.map(({ label, value, before }) => (
            <tr key={label}>
              <th scope="row" className="font-normal">
                {label}
              </th>
              {cell(value)}
              {names.before !== undefined && cell(before)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
