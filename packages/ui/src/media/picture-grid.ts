import {
  createChange,
  createRovingFocus,
  createSelection,
  definePrimitive,
  spatialMove,
} from "@ui-sdk/core";

interface GridState {
  selected: string[];
  focused: string | null;
}

interface GridOptions {
  items: readonly { readonly value: string; readonly label: string }[];
  selected: string[];
  onSelectedChange: (selected: string[]) => void;
  /** How many can be chosen. With one, the next choice takes its place. */
  most: number;
}

/** Pictures side by side to choose from, with the arrow keys in every direction. */
export const pictureGrid = definePrimitive({
  name: "picture-grid",
  options: {
    items: "value",
    selected: "value",
    onSelectedChange: "callback",
    most: "number",
  },
  controlled: ["selected"],
  state: ({ selected }: GridOptions): GridState => ({ selected, focused: null }),
  sync: ({ selected }) => ({ selected }),
  api: (context) => {
    const change = createChange(context);
    const items = () => context.options().items;
    const isMultiple = () => context.options().most > 1;
    return {
      items,
      isMultiple,
      roving: createRovingFocus<GridState, { value: string }>(context, {
        slot: "item",
        key: "focused",
        move: spatialMove(),
      }),
      selection: createSelection(context, {
        key: "selected",
        set: (selected, details) =>
          selected.length <= context.options().most && change("selected", selected, details),
        order: () => items().map(({ value }) => value),
        multiple: isMultiple,
      }),
      setValue: (value: string) => change("selected", [value], { reason: "imperative" }),
    };
  },
  slots: (slot) => ({
    root: slot({
      role: "listbox",
      keys: { none: "The items move the focus themselves." },
      focus: { none: "One of the items has the tab stop." },
      attrs: (_, { api }) => ({
        "aria-multiselectable": api.isMultiple() ? "true" : undefined,
      }),
    }),
    item: slot<{ value: string }>({
      role: "option",
      props: { value: "string" },
      focus: "roving",
      attrs: (state, part) => ({
        "aria-selected": state.selected.includes(part.key) ? "true" : "false",
        "data-selected": state.selected.includes(part.key) ? "" : undefined,
        tabindex: part.api.roving.tabIndex(state, part),
      }),
      press: ({ api, key }, event) => {
        api.selection.toggle(key, { reason: "item-press", event });
      },
      on: {
        keydown: (event, { el, api, key }) => {
          if (event.key === " " || event.key === "Enter") {
            event.preventDefault();
            api.selection.toggle(key, { reason: "item-press", event });
          } else if (el) api.roving.keydown(event, el);
        },
      },
      bind: (el, part) => part.api.roving.bind(el, part),
    }),
  }),
  agent: { actions: ["setValue"], closed: true, items: (api) => api.items() },
});
