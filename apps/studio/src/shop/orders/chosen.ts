import type { Selected } from "@repo/ui";

import { api, type Question } from "../../api.ts";
import type { ListedOrder } from "../data.ts";

/** So many can be printed or sent at once. A shop with more of them does it in two rounds. */
export const mostAtOnce = 500;
/** The Runtime gives no more on one page. */
const pageSize = 100;

type Asked = Omit<Question<"orders.list">, "limit" | "cursor" | "total">;
interface Choice extends Pick<Selected, "selection" | "count"> {
  /** What the list was asked. */
  readonly asked: Asked;
}

/** The orders that somebody chose in a list, in its order, wherever its pages end. */
export async function readChosen({ selection, asked, count }: Choice) {
  const isChosen = ({ id }: ListedOrder) =>
    selection.kind === "rows" ? selection.ids.includes(id) : !selection.except.includes(id);
  const chosen: ListedOrder[] = [];
  const readFrom = async (cursor: string | null): Promise<void> => {
    const page = await api.call("orders.list", { ...asked, limit: pageSize, cursor });
    chosen.push(...page.items.filter(isChosen));
    if (page.nextCursor !== null && chosen.length < count) await readFrom(page.nextCursor);
  };
  await readFrom(null);
  return chosen;
}
