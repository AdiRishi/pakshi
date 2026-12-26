import {
  createChange,
  createRovingFocus,
  createTransfer,
  definePrimitive,
  elements,
  keepFocus,
  spatialMove,
  type TransferDraft,
  type TransferLists,
  type TransferMessage,
} from "@ui-sdk/core";

import { longPress } from "../app/long-press.ts";
import { readLines } from "../page/readable.tsx";

export interface Move {
  /** Which card. */
  readonly id: string;
  readonly from: string;
  readonly to: string;
  /** Its place in the new column, from 0. */
  readonly index: number;
}

interface BoardState {
  lists: TransferLists;
  focused: string | null;
  moving: TransferDraft | null;
}

interface BoardOptions {
  lists: TransferLists;
  /** Says whether the card may stay where it was put. */
  onMove: (move: Move) => boolean;
  labelOf: (id: string) => string;
  columnLabelOf: (id: string) => string;
  accepts: (id: string, column: string) => boolean;
  message: (message: TransferMessage) => string;
}

/** Cards that somebody carries between columns. */
export const board = definePrimitive({
  name: "board",
  options: {
    lists: "value",
    onMove: "callback",
    labelOf: "callback",
    columnLabelOf: "callback",
    accepts: "callback",
    message: "callback",
  },
  controlled: ["lists"],
  state: ({ lists }: BoardOptions): BoardState => ({ lists, focused: null, moving: null }),
  sync: ({ lists }) => ({ lists }),
  api: (context) => {
    const change = createChange(context);
    const labelOf = (id: string) => context.options().labelOf(id);
    const columnLabelOf = (id: string) => context.options().columnLabelOf(id);
    const roving = createRovingFocus<BoardState, { value: string }>(context, {
      slot: "card",
      key: "focused",
      move: spatialMove(),
    });
    const transfer = createTransfer<BoardState>(context, {
      key: "lists",
      draft: "moving",
      set: (lists, { reason, event, key, from, to, index }) =>
        context.options().onMove({ id: key, from, to, index }) &&
        change("lists", lists, { reason, event }),
      label: labelOf,
      listLabel: columnLabelOf,
      accepts: (id, column) => context.options().accepts(id, column),
      message: (what) => context.options().message(what),
    });
    const items = () => {
      const { lists } = context.options();
      return Object.entries(lists).flatMap(([column, ids]) =>
        ids.map((id) => {
          const card = elements(context, "card").find(({ key }) => key === id);
          const texts = card ? readLines(card.el) : [labelOf(id)];
          return { value: id, label: [columnLabelOf(column), ...texts].join(", ") };
        }),
      );
    };
    return {
      roving,
      transfer,
      items,
      openCard(id: string) {
        const card = elements(context, "card").find(({ key }) => key === id);
        if (!card) throw new Error(`Not on this board: ${id}`);
        card.el.querySelector("a")?.click();
      },
      /** The card stands in its old place at once after a refusal, and whoever moved it is still there. */
      putBack(id: string) {
        context.store.set({ lists: { ...context.options().lists } });
        keepFocus(() => elements(context, "card").find(({ key }) => key === id)?.el);
      },
      isCarrying: () => context.store.get().moving !== null,
      /** For an agent, with the name of the column that people see. */
      moveCard(id: string, column: string) {
        const lists = Object.keys(context.options().lists);
        const to = lists.find((one) => one === column || columnLabelOf(one) === column);
        if (to === undefined) {
          throw new Error(
            `No column "${column}". Columns: ${lists.map(columnLabelOf).join(", ")}.`,
          );
        }
        return transfer.move(id, to, 0);
      },
    };
  },
  slots: (slot) => ({
    root: slot<object, { lists: TransferLists }>({
      role: "group",
      state: (state, { api }) => ({ lists: api.transfer.lists(state) }),
    }),
    column: slot<{ value: string }>({
      role: "list",
      props: { value: "string" },
      bind: (el, { api, key }) => api.transfer.bindList(el, key),
    }),
    card: slot<{ value: string }>({
      role: "listitem",
      props: { value: "string" },
      attrs: (state, part) => ({
        tabindex: part.api.roving.tabIndex(state, part),
        "data-moving": part.api.transfer.moving(state, part.key) ? "" : undefined,
        "data-dragging": part.api.transfer.dragging(state, part.key) ? "" : undefined,
      }),
      on: {
        keydown: (event, { el, api, key }) => {
          if (event.target !== el || !el) return;
          if (event.key === "Enter" && !api.isCarrying()) {
            el.querySelector("a")?.click();
            return;
          }
          if (!api.transfer.keydown(event, key)) api.roving.keydown(event, el);
        },
        pointerdown: (event, { el, api, key }) => {
          if (el) longPress.press(event, el, () => api.transfer.pointerdown(event, key));
        },
      },
      bind: (el, part) => {
        const stops = [
          part.api.roving.bind(el, part),
          part.api.transfer.bindItem(el, part.key),
          longPress.bind(el),
        ];
        return () => {
          for (const stop of stops) stop();
        };
      },
    }),
  }),
  agent: { actions: ["moveCard", "openCard"], items: (api) => api.items() },
});
