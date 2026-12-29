export interface ChartPoint {
  /** What the point is about, as people read it, such as "Tue, 29 Dec". */
  readonly label: string;
  /** A shorter axis label when the table and tooltip show several dates. */
  readonly tick?: string;
  /** `null` where nothing was recorded. The line has a gap there, which is not the same as zero. */
  readonly value: number | null;
  /** The same time before, to compare with. `null` where nothing was recorded then. */
  readonly before?: number | null;
}

export interface ChartProps {
  /** What it shows, such as "Sales per day". */
  title: string;
  points: readonly ChartPoint[];
  /** What the lines are, such as "This week" and "The week before". The second one shows if it has a name. */
  names: { readonly value: string; readonly before?: string };
  /** Writes a value in full, such as "₹1,899". */
  format: (value: number) => string;
}
