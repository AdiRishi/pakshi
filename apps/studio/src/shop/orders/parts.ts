import type { Order } from "../data.ts";

/** The lines of which something is left, with how much. */
export const leftIn = ({ lines }: Pick<Order, "lines">) =>
  lines
    .map((line) => ({ ...line, left: line.quantity - line.returned }))
    .filter(({ left }) => left > 0);
