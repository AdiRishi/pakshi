import type { ChartProps } from "./points.ts";

/** What a chart shows, in numbers, for whoever can't see it or wants to know exactly. */
export const Numbers = ({ title, points, names, format }: ChartProps) => (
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
            <td>{format(value)}</td>
            {names.before !== undefined && <td>{before === undefined ? "" : format(before)}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);
