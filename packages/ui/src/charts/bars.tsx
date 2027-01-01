interface BarsProps {
  /** What it shows, such as "Best sellers". */
  title: string;
  items: readonly { readonly label: string; readonly value: number }[];
  format: (value: number) => string;
}

/** Things side by side by their size, in the order that they come in. */
export function Bars({ title, items, format }: BarsProps) {
  const highest = Math.max(0, ...items.map(({ value }) => value)) || 1;
  return (
    <figure className="ui-panel m-0 grid content-start gap-3">
      <figcaption>
        <h3 className="text-sm wrap-anywhere">{title}</h3>
      </figcaption>
      <ul className="m-0 grid list-none gap-2.5 p-0">
        {items.map(({ label, value }) => (
          <li key={label} className="grid gap-1">
            <span className="flex justify-between gap-4">
              <span className="min-w-0 wrap-anywhere">{label}</span>
              <span className="tabular-nums">{format(value)}</span>
            </span>
            <span aria-hidden className="bg-muted h-1 overflow-hidden rounded-full">
              <span
                className="bg-primary block h-full rounded-full"
                style={{ width: `${(Math.max(0, value) / highest) * 100}%` }}
              />
            </span>
          </li>
        ))}
      </ul>
    </figure>
  );
}
