import type { ReactNode } from "react";

interface NumbersTableProps {
  label: string;
  /** What stands above each column. The first one names the rows, and the others have numbers. */
  head: readonly [string, ...string[]];
  rows: readonly { readonly id: string; readonly cells: readonly [ReactNode, ...ReactNode[]] }[];
}

/** A few rows of numbers that lead nowhere, such as what sold best. */
export const NumbersTable = ({ label, head, rows }: NumbersTableProps) => (
  <table
    aria-label={label}
    className="[&_tr]:border-border w-full max-w-3xl tabular-nums [&_:is(td,th)]:py-2.5 [&_:is(td,th)]:ps-4 [&_:is(td,th)]:text-end [&_:is(td,th):first-child]:ps-0 [&_:is(td,th):first-child]:text-start [&_tr]:border-b"
  >
    <thead>
      <tr className="text-muted-foreground">
        {head.map((name) => (
          <th key={name} scope="col" className="font-normal">
            {name}
          </th>
        ))}
      </tr>
    </thead>
    <tbody>
      {rows.map(({ id, cells: [first, ...others] }) => (
        <tr key={id}>
          <th scope="row" className="font-normal wrap-anywhere">
            {first}
          </th>
          {others.map((cell, at) => (
            <td key={head[at + 1]}>{cell}</td>
          ))}
        </tr>
      ))}
    </tbody>
  </table>
);
