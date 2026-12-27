import { renderElement, usePart, usePrimitive } from "@ui-sdk/react/primitive";
import type { ReactElement, ReactNode } from "react";

import type { Question } from "../actions/action.ts";
import { askAndRun, runAction } from "../actions/question.tsx";
import { useUi } from "../app/context.ts";
import { inBackground } from "../app/in-background.ts";
import { board, type Move } from "./cards.ts";

export interface BoardColumn<Card> {
  readonly id: string;
  readonly name: string;
  readonly cards: readonly Card[];
  /** How many there are, if that is more than its cards. */
  readonly count?: number | undefined;
  /** What stands beside the name, such as the sum of its cards. */
  readonly note?: ReactNode;
  /** Is asked before a card comes here, such as where it sends an email to a customer. */
  readonly asks?: (card: Card) => Question;
}

interface BoardProps<Card> {
  label: string;
  columns: readonly BoardColumn<Card>[];
  /** What a card is called. */
  titleOf: (card: Card) => string;
  linkTo?: (card: Card) => ReactElement;
  /** What else is on a card. */
  children?: (card: Card) => ReactNode;
  /** Stores a move. The board shows it when `columns` has it. */
  onMove: (move: Move) => void | Promise<void>;
  canMove?: (card: Card, column: string) => boolean;
}

/** Records in columns by how far they are. */
export function Board<Card extends { readonly id: string }>({
  label,
  columns,
  titleOf,
  linkTo,
  children,
  onMove,
  canMove,
}: BoardProps<Card>) {
  const { language, texts, explain } = useUi();
  const cards = new Map(columns.flatMap((column) => column.cards.map((card) => [card.id, card])));
  const byId = new Map(columns.map((column) => [column.id, column]));
  const nameOf = (id: string) => {
    const card = cards.get(id);
    return card ? titleOf(card) : id;
  };
  const instance = usePrimitive(board, {
    lists: Object.fromEntries(
      columns.map((column) => [column.id, column.cards.map(({ id }) => id)]),
    ),
    labelOf: nameOf,
    columnLabelOf: (id) => byId.get(id)?.name ?? id,
    accepts: (id, column) => {
      const card = cards.get(id);
      return card !== undefined && (canMove?.(card, column) ?? true);
    },
    message: texts.board.moved,
    onMove: (move) => {
      const card = cards.get(move.id);
      const store = async () => {
        try {
          await onMove(move);
        } catch (error) {
          instance.api.putBack(move.id);
          throw error;
        }
      };
      const asks = move.from === move.to || !card ? undefined : byId.get(move.to)?.asks?.(card);
      if (!asks) {
        inBackground(runAction({ onAction: store }, explain));
        return true;
      }
      inBackground(askAndRun(asks, store).then(() => instance.api.roving.focus(move.id)));
      // The card waits in its old place for the answer.
      return false;
    },
  });
  return usePart(
    instance,
    "root",
    {},
    {
      "aria-label": label,
      className: "flex gap-4 overflow-x-auto pb-3 max-sm:snap-x max-sm:snap-mandatory",
      children: ({ lists }) =>
        columns.map(({ id, name, note, count }) => {
          const ids = lists[id] ?? [];
          return (
            <section
              key={id}
              className="flex max-w-96 min-w-[min(15rem,85%)] flex-1 snap-start flex-col gap-2"
            >
              <header className="flex items-baseline gap-2">
                <h2 className="text-sm">{name}</h2>
                <span className="text-muted-foreground tabular-nums">
                  {(count ?? ids.length).toLocaleString(language)}
                </span>
                {note !== undefined && (
                  <span className="text-muted-foreground ms-auto">{note}</span>
                )}
              </header>
              <Column value={id} label={name}>
                {ids.map((cardId) => {
                  const card = cards.get(cardId);
                  return (
                    card && (
                      <Card key={cardId} value={cardId} hint={texts.board.hint}>
                        <p className="font-medium wrap-anywhere">
                          {linkTo
                            ? renderElement(
                                "a",
                                {
                                  className: "no-underline hover:underline",
                                  tabIndex: -1,
                                  draggable: false,
                                  children: titleOf(card),
                                },
                                linkTo(card),
                              )
                            : titleOf(card)}
                        </p>
                        {children?.(card)}
                      </Card>
                    )
                  );
                })}
              </Column>
            </section>
          );
        }),
    },
    "div",
  );
}

const Column = ({
  value,
  label,
  children,
}: {
  value: string;
  label: string;
  children: ReactNode;
}) =>
  usePart(
    board,
    "column",
    { value },
    {
      "aria-label": label,
      className: "bg-muted rounded-panel m-0 flex min-h-24 flex-1 list-none flex-col gap-2 p-2",
      children,
    },
    "ul",
  );

const Card = ({ value, hint, children }: { value: string; hint: string; children: ReactNode }) =>
  usePart(
    board,
    "card",
    { value },
    {
      "aria-roledescription": hint,
      className:
        "bg-background border-border rounded-ui focus-visible:outline-ring grid cursor-grab touch-manipulation gap-1 border p-3 select-none focus-visible:outline-2 data-dragging:border-dashed data-dragging:opacity-50 data-moving:border-foreground",
      children,
    },
    "li",
  );
