export interface ChartPoint {
  /** What the point is about, as people read it, such as "Tue, 29 Dec". */
  readonly label: string;
  readonly value: number;
  /** The same time before, to compare with. */
  readonly before?: number;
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
