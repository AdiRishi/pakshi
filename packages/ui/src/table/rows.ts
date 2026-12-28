import { createChange, createSelection, definePrimitive, elements } from "@ui-sdk/core";

import { readLines } from "../page/readable.tsx";

interface TableState {
  selected: string[];
}

interface TableOptions {
  /** Every row on the screen, in its order. */
  rows: readonly string[];
  selected: string[];
  canSelect: boolean;
  canOpen: boolean;
  onSelectedChange: (selected: string[]) => void;
  onSelectMatching?: () => void;
  /** Lets go of everything, also on other pages. */
  onClear: () => void;
}

const controls = "a, button, input, [role=checkbox]";

/** The rows of a table that somebody selects, also in ranges, and walks through with the keyboard. */
export const dataTable = definePrimitive({
  name: "data-table",
  options: {
    rows: "value",
    selected: "value",
    canSelect: "boolean",
    canOpen: "boolean",
    onSelectedChange: "callback",
    onSelectMatching: "callback",
    onClear: "callback",
  },
  controlled: ["selected"],
  state: ({ selected }: TableOptions): TableState => ({ selected }),
  sync: ({ selected }) => ({ selected }),
  api: (context) => {
    const change = createChange(context);
    const selection = createSelection(context, {
      key: "selected",
      set: (selected, details) => change("selected", selected, details),
      order: () => context.options().rows,
      multiple: () => true,
    });
    const rows = () => elements(context, "row");
    return {
      selection,
      rows,
      // ui-sdk discovers the currently available actions by their method names.
      get selectRows() {
        if (!context.options().canSelect) return undefined;
        return (values: string[]) => {
          const missing = values.filter((value) => !context.options().rows.includes(value));
          if (missing.length) throw new Error(`Not on this page: ${missing.join(", ")}`);
          return change("selected", [...new Set(values)], { reason: "imperative" });
        };
      },
      get selectAllThatMatch() {
        return context.options().canSelect ? context.options().onSelectMatching : undefined;
      },
      get clearSelection() {
        return context.options().canSelect ? context.options().onClear : undefined;
      },
      get openRow() {
        if (!context.options().canOpen) return undefined;
        return (value: string) => {
          const row = rows().find(({ key }) => key === value);
          if (!row) throw new Error(`Not on this page: ${value}`);
          row.el.querySelector<HTMLAnchorElement>("th a")?.click();
        };
      },
      items: () =>
        rows().map(({ key, el }) => ({
          value: key,
          label: [...el.querySelectorAll("[data-column]")]
            .map((cell) => {
              const [text] = readLines(cell);
              const name = cell.getAttribute("data-label");
              return text === undefined || name === null ? text : `${name}: ${text}`;
            })
            .filter(Boolean)
            .join(", "),
        })),
    };
  },
  slots: (slot) => ({
    root: slot({
      on: {
        keydown: (event, { api }) => {
          const { target } = event;
          // A menu of a row lies in the row, and has keys of its own.
          if (!(target instanceof Element) || target.closest("[popover]")) return;
          if (!api.clearSelection) return;
          if (event.key === "a" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            api.selection.toggleAll({ reason: "list-navigation", event });
          } else if (event.key === "Escape") {
            api.clearSelection();
          }
        },
      },
    }),
    row: slot<{ value: string }>({
      props: { value: "string" },
      attrs: ({ selected }, { key }) => ({
        "data-selected": selected.includes(key) ? "" : undefined,
      }),
      on: {
        keydown: (event, { el, key, api }) => {
          const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
          const { target } = event;
          if (!step || !el || !(target instanceof Element) || target.closest("[popover]")) return;
          const rows = api.rows();
          const next = rows[rows.findIndex((row) => row.key === key) + step];
          if (!next) return;
          event.preventDefault();
          // The same control of the next row, such as its checkbox.
          const at = [...el.querySelectorAll(controls)].indexOf(target);
          const inNext = next.el.querySelectorAll<HTMLElement>(controls);
          (inNext[at] ?? inNext[0])?.focus();
          if (event.shiftKey && api.selectRows) {
            api.selection.extend(next.key, { from: key, reason: "list-navigation", event });
          } else api.selection.setAnchor(next.key);
        },
      },
    }),
  }),
  agent: {
    items: (api) => api.items(),
  },
});
