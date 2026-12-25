import {
  createChange,
  createReorder,
  definePrimitive,
  type ReorderDraft,
  type ReorderMessage,
} from "@ui-sdk/core";

interface SortableState {
  order: string[];
  moving: ReorderDraft | null;
}

interface SortableOptions {
  order: string[];
  onOrderChange: (order: string[]) => void;
  orientation: "vertical" | "grid";
  labelOf: (value: string) => string;
  message: (message: ReorderMessage) => string;
}

/** A list that somebody puts in order, by a handle at each item. */
export const sortable = definePrimitive({
  name: "sortable-list",
  options: {
    order: "value",
    onOrderChange: "callback",
    orientation: "string",
    labelOf: "callback",
    message: "callback",
  },
  controlled: ["order"],
  state: ({ order }: SortableOptions): SortableState => ({ order, moving: null }),
  sync: ({ order }) => ({ order }),
  api: (context) => {
    const change = createChange(context);
    const reorder = createReorder(context, {
      slot: "item",
      key: "order",
      draft: "moving",
      set: (order, details) => change("order", order, details),
      orientation: () => context.options().orientation,
      label: (value) => context.options().labelOf(value),
      message: (message) => context.options().message(message),
    });
    return {
      reorder,
      isCarrying: () => context.store.get().moving !== null,
      /** For an agent, with the places counted from 1. */
      moveTo: (value: string, place: number) => reorder.move(value, place - 1),
      items: () => {
        const { order, labelOf } = context.options();
        return order.map((value) => ({ value, label: labelOf(value) }));
      },
    };
  },
  slots: (slot) => ({
    root: slot<object, { order: string[] }>({
      role: "list",
      state: (state, { api }) => ({ order: api.reorder.order(state) }),
    }),
    item: slot<{ value: string }>({
      role: "listitem",
      props: { value: "string" },
      attrs: (state, { api, key }) => ({
        "data-moving": api.reorder.moving(state, key) ? "" : undefined,
        "data-dragging": api.reorder.dragging(state, key) ? "" : undefined,
      }),
      bind: (el, part) => part.api.reorder.bind(el, part),
    }),
  }),
  agent: { actions: ["moveTo"], items: (api) => api.items() },
});
